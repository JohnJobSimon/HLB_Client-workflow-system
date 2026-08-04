// Resolves the signed-in user and provides the standard entry point for
// authorised database work. Server-side only.
//
// Everything here is wrapped in React's cache() so it runs at most once per
// render pass however many components ask — the app layout and the page
// beneath it both need the profile.
//
// The profile read is folded into the caller's own transaction. It used to open
// a second one: getCurrentUser() opened a transaction to read one row, then
// withAuth() opened another for the page's real query. A transaction costs two
// round trips before it does any work of its own (BEGIN, COMMIT), so that was
// four round trips — about 250ms against a remote database — spent re-reading a
// single users row on every render.
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Prisma, User } from "../../generated/prisma/client";
import { createClient } from "@/lib/supabase/server";
import {
  USER_ID_HEADER,
  USER_SIG_HEADER,
  isForwardedIdTrustworthy,
} from "@/lib/auth-forward";
import { withRLS } from "@/lib/db";

// The proxy has already validated the session and forwarded the user id, which
// saves a second round trip to Supabase Auth (~300ms).
//
// That header is only a fast path, never the source of truth: a header is a
// string anyone can send, so it is accepted only when it carries the proxy's
// HMAC signature. Absent, unsigned or mis-signed — a route the proxy matcher
// skips, a forged request, a missing AUTH_FORWARD_SECRET — and we fall through
// to the real Supabase Auth check below.
export const getAuthUserId = cache(async (): Promise<string> => {
  const requestHeaders = await headers();
  const forwarded = requestHeaders.get(USER_ID_HEADER);

  if (await isForwardedIdTrustworthy(forwarded, requestHeaders.get(USER_SIG_HEADER))) {
    return forwarded!;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return user.id;
});

// One slot per render pass, holding the in-flight (or finished) profile read.
// cache() gives it request scope; whichever caller needs the profile first
// fills it and everyone else awaits the same promise. That is what lets the
// read happen inside a transaction the page was going to open anyway.
const profileSlot = cache((): { promise?: Promise<User | null> } => ({}));

// Request scope is not enough on its own. The layout renders before the page,
// so it always won the race to read the profile and the page's transaction
// never got to fold it in; and a server action plus the re-render that follows
// it are two render passes, so the same row was read twice per submit.
//
// So the row is also held in memory for a short while, per process. What that
// is and is not: it drives the header and the nav's manage-only link, and it is
// never the thing that grants access — every statement still runs under RLS,
// which re-derives the caller's division and role from the user id at the
// database. A role changed in Supabase therefore takes effect on the next
// statement; only the nav lags, and only until the entry expires.
//
// Roles are set from invite metadata by the auth.users -> public.users trigger
// and nothing in the app writes them, so there is no in-app change to
// invalidate. The map is bounded by the number of signed-in users (15-20 here).
//
// It hangs off globalThis for the same reason the Prisma client does: a server
// action and the render that follows it are bundled into different module
// layers, so a plain module-level Map is instantiated twice and the action
// never sees what the render cached. Measured — the profile row was still being
// read on every submit until this moved onto globalThis.
const PROFILE_TTL_MS = 60_000;

const globalForProfiles = globalThis as unknown as {
  profileCache?: Map<string, { user: User; readAt: number }>;
};

const profileCache = (globalForProfiles.profileCache ??= new Map<
  string,
  { user: User; readAt: number }
>());

function cachedProfile(userId: string): User | undefined {
  const entry = profileCache.get(userId);

  if (!entry) {
    return undefined;
  }

  if (Date.now() - entry.readAt > PROFILE_TTL_MS) {
    profileCache.delete(userId);
    return undefined;
  }

  return entry.user;
}

function readProfile(userId: string, tx?: Prisma.TransactionClient): Promise<User | null> {
  const slot = profileSlot();

  if (!slot.promise) {
    const cached = cachedProfile(userId);

    slot.promise = cached
      ? Promise.resolve(cached)
      : (tx
          ? tx.user.findUnique({ where: { id: userId } })
          : withRLS(userId, (transaction) =>
              transaction.user.findUnique({ where: { id: userId } }),
            )
        ).then((user) => {
          if (user) {
            profileCache.set(userId, { user, readAt: Date.now() });
          }
          return user;
        });
  }

  return slot.promise;
}

async function requireProfile(userId: string, tx?: Prisma.TransactionClient): Promise<User> {
  const profile = await readProfile(userId, tx);

  // Signed in to Supabase Auth but no matching public.users row — the sync
  // trigger did not run, or the row was removed. Nothing to authorise.
  if (!profile) {
    redirect("/login");
  }

  // Suspending or removing an account bans it at Supabase, which stops new
  // sign-ins and stops the refresh that keeps a session alive. It does not
  // reach inside an access token that has already been minted — those stay
  // valid until they expire. This check is what closes that gap: every page and
  // every action goes through here, so the next thing a suspended user does
  // lands on /login instead of their data.
  //
  // The lag worth knowing about: the profile is cached for up to 60s per server
  // process (see above), so a suspension can take that long to bite on an
  // already-open session. suspendEmployee clears the entry in its own process
  // immediately; on another instance it waits out the TTL. The same 60s
  // trade-off the proxy's token cache already documents, and RLS is unaffected
  // either way — it re-derives role and division from the database every
  // statement.
  if (profile.status === "suspended" || profile.deletedAt) {
    redirect("/login?error=suspended");
  }

  return profile;
}

// Drops a cached profile so the next read comes from the database. Called by
// the employee actions the moment they change somebody's status, which makes a
// suspension immediate for anything served by this process rather than making
// it wait out the TTL.
export function forgetCachedProfile(userId: string): void {
  profileCache.delete(userId);
}

export const getCurrentUser = cache(async (): Promise<User> => {
  return requireProfile(await getAuthUserId());
});

// Preferred entry point for pages and actions that query the database: gives
// you the profile plus a transaction that already has the RLS context applied.
export async function withAuth<T>(
  fn: (tx: Prisma.TransactionClient, user: User) => Promise<T>,
): Promise<T> {
  const userId = await getAuthUserId();

  // If another component (the layout, usually) already started the profile
  // read, wait for it out here rather than inside the transaction below —
  // holding a pooled connection open while a different one finishes is how a
  // small pool turns into a queue.
  const alreadyReading = profileSlot().promise;
  if (alreadyReading) {
    await alreadyReading;
  }

  return withRLS(userId, async (tx) => fn(tx, await requireProfile(userId, tx)));
}

export function canManage(user: User) {
  return user.role === "manager" || user.role === "supervisor";
}
