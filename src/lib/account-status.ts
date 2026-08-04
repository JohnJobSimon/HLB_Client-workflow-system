// Account lifecycle at the moment of signing in: flipping an invited account to
// active, stamping the last login, and refusing a suspended one.
//
// Why these run on the plain Prisma client (owner) rather than through
// withRLS(): the same reason src/lib/rate-limit.ts does. Both are part of
// signing in, and at that point there is either no session yet or the caller is
// the subject of the write, not an authorised third party. Routing them through
// RLS would mean giving `users` a self-UPDATE policy, and a policy that lets a
// row edit itself is exactly the shape that has to be reasoned about very
// carefully for role and division_id. Keeping it here means `users` still has
// no self-write policy at all, and the only statements that touch these columns
// are the two below — each one narrow, each one keyed to an id the server just
// authenticated.
//
// Nothing here is an authorisation decision. RLS still derives role and
// division from the user id on every subsequent statement; these functions only
// record what happened and answer "may this person sign in at all".
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/logger";

// Read by the login action to turn Supabase's deliberately vague sign-in
// failure into something the user can act on. Returns null when the address is
// not one of ours, which is the common case for a typo.
export async function accountStatusForEmail(
  email: string,
): Promise<{ status: string; deletedAt: Date | null } | null> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { status: true, deletedAt: true },
  });

  return user ?? null;
}

// Called after a sign-in that Supabase accepted, and after an invite link is
// redeemed. Two effects, both idempotent:
//
//   - invited -> active. This is the whole "first login" transition; nobody
//     clicks anything and no manager has to confirm. Once active it stays
//     active, so re-running is harmless.
//   - last_login_at = now, every time, which is what the management list shows.
//
// A suspended account is deliberately NOT reactivated by signing in — the
// updateMany filter below only matches `invited`. A suspended user should not
// be able to sign in at all, but if one ever does (a token minted before the
// ban, inside its lifetime), this must not quietly undo the suspension.
export async function recordSuccessfulLogin(userId: string): Promise<void> {
  try {
    await prisma.$transaction([
      prisma.user.updateMany({
        where: { id: userId, status: "invited" },
        data: { status: "active" },
      }),
      prisma.user.update({
        where: { id: userId },
        data: { lastLoginAt: new Date() },
      }),
    ]);
  } catch (error) {
    // Never block a valid sign-in on bookkeeping. If this write fails the user
    // is still authenticated and every page still works; the list just shows a
    // stale "last login" until the next one succeeds.
    logError("Could not record successful login", error, { userId });
  }
}
