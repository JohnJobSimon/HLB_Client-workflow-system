// Where a reactivated account should land.
//
// Its own module rather than a helper inside the actions file for two reasons:
// a "use server" module may only export async functions, and this is the one
// piece of employee-lifecycle logic that is a pure decision worth testing
// directly (scripts/check-employee-management.ts does).
//
// The subtlety it exists for: "has never signed in" cannot be
// `lastLoginAt === null`. Every account created before last_login_at existed
// has a null there while being a perfectly established user, so that test alone
// would demote a long-standing employee to "invited" the first time they were
// suspended and brought back — and then offer to resend an invitation they
// never had. invited_at is only ever stamped by the sync trigger when an
// invitation is actually issued, so the pair distinguishes the three cases:
//
//   invitedAt set,  lastLoginAt null  -> invited, never completed setup
//   invitedAt set,  lastLoginAt set   -> invited and signed in since
//   invitedAt null                    -> predates invitations; established
export function restoredStatusFor(account: {
  invitedAt: Date | null;
  lastLoginAt: Date | null;
}): "invited" | "active" {
  const neverCompletedSetup = account.invitedAt !== null && account.lastLoginAt === null;
  return neverCompletedSetup ? "invited" : "active";
}
