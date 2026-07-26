// Resolves the signed-in user and provides the standard entry point for
// authorised database work. Server-side only.
//
// Everything here is wrapped in React's cache() so it runs at most once per
// render pass however many components ask — the app layout and the page
// beneath it both need the profile.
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

export const getCurrentUser = cache(async (): Promise<User> => {
  const userId = await getAuthUserId();
  const profile = await withRLS(userId, (tx) => tx.user.findUnique({ where: { id: userId } }));

  // Signed in to Supabase Auth but no matching public.users row — the sync
  // trigger did not run, or the row was removed. Nothing to authorise.
  if (!profile) {
    redirect("/login");
  }

  return profile;
});

// Preferred entry point for pages and actions that query the database: gives
// you the profile plus a transaction that already has the RLS context applied.
export async function withAuth<T>(
  fn: (tx: Prisma.TransactionClient, user: User) => Promise<T>,
): Promise<T> {
  const user = await getCurrentUser();
  return withRLS(user.id, (tx) => fn(tx, user));
}

export function canManage(user: User) {
  return user.role === "manager" || user.role === "supervisor";
}
