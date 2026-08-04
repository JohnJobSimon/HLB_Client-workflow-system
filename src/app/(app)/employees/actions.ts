"use server";

// Employee lifecycle: invite, resend, suspend, reactivate, reset password,
// remove. This is the only part of the app that reaches the Supabase Admin API,
// and therefore the only part where a mistake bypasses RLS instead of being
// caught by it. Three rules hold everywhere below.
//
//   1. Nothing is done to an employee whose row we did not first read back
//      under RLS. requireManagedEmployee() is that read: the policies decide
//      whether the caller can see the target at all, so a forged id from
//      another division comes back empty and the action 404s before any admin
//      call is made. The app never compares division ids itself.
//
//   2. The database is written through withAuth (RLS + the self-edit trigger),
//      never through the admin client. The admin client is used only for things
//      that live in Supabase Auth — creating a login, sending an email, banning
//      an account — because those have no RLS equivalent.
//
//   3. Where an operation touches both, the *database* is written first. Our own
//      status column is what every page and every action checks (see
//      requireProfile in current-user.ts), so writing it first means a partial
//      failure leaves the account more restricted, never less.
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { canManage, forgetCachedProfile, withAuth } from "@/lib/current-user";
import { findEmployeeById, type EmployeeRow } from "@/lib/employee-queries";
import { restoredStatusFor } from "@/lib/employee-status";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { prisma } from "@/lib/prisma";
import { failWith, runAction } from "@/lib/actions";
import { logError, logInfo, logWarn } from "@/lib/logger";
import { siteOrigin } from "@/lib/site-url";
import { employeeIdSchema, inviteEmployeeSchema } from "@/lib/validation/employee";
import {
  RATE_LIMITS,
  bucketFor,
  consumeRateLimit,
  retryAfterMessage,
} from "@/lib/rate-limit";
import type { User } from "../../../../generated/prisma/client";

const EMPLOYEES = "/employees";

// Supabase expresses a ban as a duration, not a flag, so "indefinite" is spelled
// as a century. Reactivating sets it back to "none".
const BAN_FOREVER = "876000h";

// Success is a redirect carrying a message, mirroring failWith() — the page
// reads it back off the query string. Same shape as the error path so the two
// cannot drift into different mechanisms.
function succeedWith(returnTo: string, message: string): never {
  const separator = returnTo.includes("?") ? "&" : "?";
  redirect(`${returnTo}${separator}notice=${encodeURIComponent(message)}`);
}

// ---------------------------------------------------------------------------
// The gate every action goes through.
//
// Returns the caller and the target employee, or does not return at all. The
// permission decision is the RLS-filtered read, not the canManage() line above
// it: canManage decides whether this person gets a page, RLS decides which rows
// exist for them. An employee who forged a request gets 404 from canManage; a
// manager who forged another division's id gets 404 because the read is empty.
// ---------------------------------------------------------------------------
async function requireManagedEmployee(
  rawId: string,
): Promise<{ actor: User; employee: EmployeeRow }> {
  const parsed = employeeIdSchema.safeParse(rawId);

  if (!parsed.success) {
    notFound();
  }

  return withAuth(async (tx, actor) => {
    if (!canManage(actor)) {
      notFound();
    }

    const employee = await findEmployeeById(tx, parsed.data);

    if (!employee) {
      notFound();
    }

    return { actor, employee };
  });
}

// Supabase's errors are for developers. These are the few a manager can act on;
// everything else becomes the generic sentence and goes to the log in full.
function friendlyAuthError(message: string | undefined): string | null {
  const text = (message ?? "").toLowerCase();

  if (text.includes("rate limit") || text.includes("over_email_send_rate_limit")) {
    // The single most likely failure in production until a real SMTP provider
    // is configured — Supabase's built-in sender allows only a few messages an
    // hour. Confirmed by hitting it while testing this module.
    return "Supabase's email limit has been reached. Wait a few minutes and try again, or configure a dedicated email provider.";
  }

  if (text.includes("already registered") || text.includes("already been registered")) {
    return "That email address already has an account.";
  }

  if (text.includes("invalid") && text.includes("email")) {
    return "Supabase rejected that email address. Check it is a real, deliverable address.";
  }

  return null;
}

// ---------------------------------------------------------------------------
// Invite
// ---------------------------------------------------------------------------
export async function inviteEmployee(formData: FormData) {
  const returnTo = EMPLOYEES;

  const parsed = inviteEmployeeSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    role: formData.get("role"),
    divisionId: formData.get("divisionId"),
    phone: formData.get("phone"),
  });

  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  const { name, email, role, divisionId, phone } = parsed.data;

  const actor = await withAuth(async (_tx, currentUser) => {
    if (!canManage(currentUser)) {
      notFound();
    }
    return currentUser;
  });

  // The new account must land in the inviter's own division. Enforced here so
  // the message is a sentence, and again by handle_new_auth_user() in the
  // database so a tampered form field cannot get past it — that trigger runs
  // SECURITY DEFINER on a path RLS never sees, which is exactly why it carries
  // the check rather than relying on this one.
  if (divisionId !== actor.divisionId) {
    logWarn("Rejected cross-division invitation", {
      actorId: actor.id,
      actorDivision: actor.divisionId,
      requestedDivision: divisionId,
    });
    failWith(returnTo, "You can only invite people into your own division.");
  }

  // Bounded per manager. Every send costs a real email on the firm's domain,
  // and a burst that bounces is how a sending reputation is spent.
  const limit = await consumeRateLimit(
    bucketFor.employeeInvite(actor.id),
    RATE_LIMITS.employeeInvite,
  );

  if (!limit.allowed) {
    failWith(returnTo, `Too many invitations sent. ${retryAfterMessage(limit.retryAfterSeconds)}`);
  }

  // Read through the plain client on purpose. The email column is unique across
  // the whole table, so a clash with somebody in another division is possible —
  // and that row is invisible under RLS, which would turn a preventable clash
  // into a raw unique-constraint error surfacing as "Something went wrong".
  // What is *reported* back is deliberately coarse for exactly the same reason
  // it is read this way: the manager learns the address is taken, not who has
  // it or where.
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, divisionId: true, deletedAt: true, status: true },
  });

  if (existing && !existing.deletedAt) {
    failWith(
      returnTo,
      existing.divisionId === actor.divisionId
        ? `${existing.name} already has an account with that email.`
        : "That email address is already in use.",
    );
  }

  // A previously removed colleague coming back. Their profile row still exists
  // (removal is a soft delete, because assignments point at it), so the account
  // is restored rather than duplicated — inserting a second row would fail on
  // the unique email anyway, and would orphan their history if it did not.
  if (existing?.deletedAt) {
    if (existing.divisionId !== actor.divisionId) {
      failWith(returnTo, "That email address is already in use.");
    }

    await runAction({ name: "inviteEmployee:restore", returnTo }, async () => {
      await withAuth((tx) =>
        tx.user.update({
          where: { id: existing.id },
          data: { deletedAt: null, status: "invited", name, role, phone: phone || null },
        }),
      );

      const { error } = await adminClient().auth.admin.updateUserById(existing.id, {
        ban_duration: "none",
      });

      if (error) {
        logError("Could not lift ban while restoring employee", error, { userId: existing.id });
      }
    });

    forgetCachedProfile(existing.id);
    const emailProblem = await sendInvitationEmail(email, { restored: true });
    revalidatePath(EMPLOYEES);
    logInfo("Restored a removed employee", { actorId: actor.id, userId: existing.id, emailProblem });

    // The account is back either way — that already happened above. Only the
    // email is in doubt, so the message says exactly that rather than implying
    // the whole operation failed.
    succeedWith(
      returnTo,
      emailProblem
        ? `${name}'s account has been restored, but the invitation email could not be sent. ${emailProblem}`
        : `${name} has been restored and sent a new invitation.`,
    );
  }

  const created = await runAction({ name: "inviteEmployee", returnTo }, async () => {
    // Creates the auth account AND sends the invitation in one call. The
    // profile row is not written here — handle_new_auth_user() creates it from
    // this metadata as the auth row is inserted, so there is no window where a
    // login exists without a profile, and no second write to race with.
    const { data, error } = await adminClient().auth.admin.inviteUserByEmail(email, {
      data: {
        name,
        role,
        division_id: divisionId,
        phone: phone || "",
        invited_by: actor.id,
        status: "invited",
      },
      redirectTo: `${await siteOrigin()}/auth/callback`,
    });

    if (error) {
      logError("Invitation failed", error, { actorId: actor.id, email, role });
      failWith(returnTo, friendlyAuthError(error.message) ?? "Could not send the invitation. Please try again.");
    }

    return data.user;
  });

  revalidatePath(EMPLOYEES);
  logInfo("Employee invited", { actorId: actor.id, userId: created?.id, role });
  succeedWith(returnTo, `Invitation sent to ${email}.`);
}

// Shared by the invite-restore path and the explicit resend button.
//
// Two ways to put a fresh link in someone's inbox, because which one works
// depends on state we do not control: inviteUserByEmail is the right call for
// an account that has never been set up, but Supabase refuses it once an
// address is registered. A recovery email reaches the same place — /auth/callback
// establishes a session and /reset-password sets the first password just as
// well as it replaces a forgotten one — so it is the fallback rather than a
// second-class option.
//
// Returns a message on failure rather than redirecting, because the two callers
// need different things from a failure. A resend that could not send has
// achieved nothing and should say so plainly; a *restore* has already brought
// the account back before this runs, and reporting that as a bare error would
// be false — the manager would see an error next to a colleague who is visibly
// back on the list.
async function sendInvitationEmail(
  email: string,
  { restored = false }: { restored?: boolean } = {},
): Promise<string | null> {
  const origin = await siteOrigin();
  const supabase = await createClient();

  if (!restored) {
    const { error } = await adminClient().auth.admin.inviteUserByEmail(email, {
      redirectTo: `${origin}/auth/callback`,
    });

    if (!error) {
      return null;
    }

    const friendly = friendlyAuthError(error.message);

    // Anything except "this address is already registered" is a real failure
    // worth stopping on — a rate limit especially, because falling through
    // would just hit the same limit again.
    if (friendly && !friendly.startsWith("That email address already")) {
      logWarn("Invitation resend failed", { email, reason: error.message });
      return friendly;
    }

    logInfo("Falling back to a recovery link for resend", { email });
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/callback?next=/reset-password`,
  });

  if (error) {
    logWarn("Could not send setup email", { email, reason: error.message });
    return friendlyAuthError(error.message) ?? "Could not send the email. Please try again.";
  }

  return null;
}

// ---------------------------------------------------------------------------
// Resend invitation
// ---------------------------------------------------------------------------
export async function resendInvitation(employeeId: string) {
  const returnTo = EMPLOYEES;
  const { actor, employee } = await requireManagedEmployee(employeeId);

  // Only meaningful for somebody who has never signed in. Offering it for an
  // active colleague would send them a link that looks like an account reset
  // they did not ask for.
  if (employee.status !== "invited") {
    failWith(returnTo, `${employee.name} has already set up their account.`);
  }

  const limit = await consumeRateLimit(
    bucketFor.employeeInvite(actor.id),
    RATE_LIMITS.employeeInvite,
  );

  if (!limit.allowed) {
    failWith(returnTo, `Too many invitations sent. ${retryAfterMessage(limit.retryAfterSeconds)}`);
  }

  // A resend that could not send has achieved nothing, so this one does fail.
  const emailProblem = await sendInvitationEmail(employee.email);

  if (emailProblem) {
    failWith(returnTo, emailProblem);
  }

  logInfo("Invitation resent", { actorId: actor.id, userId: employee.id });
  succeedWith(returnTo, `A new invitation has been sent to ${employee.email}.`);
}

// ---------------------------------------------------------------------------
// Suspend
// ---------------------------------------------------------------------------
export async function suspendEmployee(employeeId: string) {
  const returnTo = EMPLOYEES;
  const { actor, employee } = await requireManagedEmployee(employeeId);

  // The database trigger refuses this too (a row cannot change its own status),
  // so this check exists to make the refusal a sentence rather than a 42501
  // arriving as "Something went wrong".
  if (employee.id === actor.id) {
    failWith(returnTo, "You cannot suspend your own account.");
  }

  if (employee.status === "suspended") {
    failWith(returnTo, `${employee.name} is already suspended.`);
  }

  await runAction({ name: "suspendEmployee", returnTo }, async () => {
    // Ours first — see rule 3 at the top of this file. Every page checks this
    // column, so once it is written the account is effectively out even if the
    // Supabase call below fails.
    await withAuth((tx) =>
      tx.user.update({ where: { id: employee.id }, data: { status: "suspended" } }),
    );

    // Belt to that brace: banning blocks new sign-ins and stops the refresh
    // that keeps a session alive. Neither reaches inside an access token that
    // has already been issued — those stay valid until they expire — which is
    // why the status column above, checked on every render, is the thing that
    // actually ends the session.
    const { error } = await adminClient().auth.admin.updateUserById(employee.id, {
      ban_duration: BAN_FOREVER,
    });

    if (error) {
      // Logged, not surfaced. The employee is already locked out by the column
      // we just wrote; failing the action here would tell the manager nothing
      // happened, which would be false.
      logError("Could not ban a suspended account at Supabase", error, { userId: employee.id });
    }
  });

  forgetCachedProfile(employee.id);
  revalidatePath(EMPLOYEES);
  logInfo("Employee suspended", { actorId: actor.id, userId: employee.id });
  succeedWith(returnTo, `${employee.name} has been suspended and signed out.`);
}

// ---------------------------------------------------------------------------
// Reactivate
// ---------------------------------------------------------------------------
export async function reactivateEmployee(employeeId: string) {
  const returnTo = EMPLOYEES;
  const { actor, employee } = await requireManagedEmployee(employeeId);

  if (employee.status !== "suspended") {
    failWith(returnTo, `${employee.name} is not suspended.`);
  }

  // Back to where they were, not blanket "active" — see restoredStatusFor for
  // why "never signed in" is not simply a null last_login_at.
  const restoredStatus = restoredStatusFor(employee);

  await runAction({ name: "reactivateEmployee", returnTo }, async () => {
    const { error } = await adminClient().auth.admin.updateUserById(employee.id, {
      ban_duration: "none",
    });

    if (error) {
      logError("Could not lift ban", error, { userId: employee.id });
      failWith(returnTo, "Could not reactivate the account. Please try again.");
    }

    await withAuth((tx) =>
      tx.user.update({ where: { id: employee.id }, data: { status: restoredStatus } }),
    );
  });

  forgetCachedProfile(employee.id);
  revalidatePath(EMPLOYEES);
  logInfo("Employee reactivated", { actorId: actor.id, userId: employee.id, restoredStatus });
  succeedWith(
    returnTo,
    restoredStatus === "invited"
      ? `${employee.name} can sign in again once they accept their invitation.`
      : `${employee.name} can sign in again.`,
  );
}

// ---------------------------------------------------------------------------
// Send a password reset
// ---------------------------------------------------------------------------
export async function sendPasswordReset(employeeId: string) {
  const returnTo = EMPLOYEES;
  const { actor, employee } = await requireManagedEmployee(employeeId);

  if (employee.status === "suspended") {
    failWith(returnTo, `${employee.name} is suspended. Reactivate the account first.`);
  }

  // Budgeted against the same per-recipient bucket as the public
  // /forgot-password form, so a manager clicking this cannot be used to get
  // around that limit and flood a colleague's inbox.
  const limit = await consumeRateLimit(
    bucketFor.passwordResetEmail(employee.email),
    RATE_LIMITS.passwordResetEmail,
  );

  if (!limit.allowed) {
    failWith(
      returnTo,
      `A reset was requested for ${employee.name} very recently. ${retryAfterMessage(limit.retryAfterSeconds)}`,
    );
  }

  await runAction({ name: "sendPasswordReset", returnTo }, async () => {
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(employee.email, {
      redirectTo: `${await siteOrigin()}/auth/callback?next=/reset-password`,
    });

    if (error) {
      logWarn("Manager-initiated password reset failed", {
        userId: employee.id,
        reason: error.message,
      });
      failWith(returnTo, friendlyAuthError(error.message) ?? "Could not send the reset email.");
    }
  });

  logInfo("Password reset sent by manager", { actorId: actor.id, userId: employee.id });
  succeedWith(returnTo, `A password reset link has been sent to ${employee.email}.`);
}

// ---------------------------------------------------------------------------
// Remove
// ---------------------------------------------------------------------------
export async function removeEmployee(employeeId: string) {
  const returnTo = EMPLOYEES;
  const { actor, employee } = await requireManagedEmployee(employeeId);

  if (employee.id === actor.id) {
    failWith(returnTo, "You cannot remove your own account.");
  }

  // The blocking rule, and the reason it is phrased with the number: a manager
  // who is told "reassign their work first" still has to go and find out what
  // that work is. This count is the same one the list shows and the same
  // definition the workload table uses.
  if (employee.activeAssignments > 0) {
    failWith(
      returnTo,
      `${employee.name} still has ${employee.activeAssignments} active assignment${
        employee.activeAssignments === 1 ? "" : "s"
      }. Reassign or complete them before removing the account.`,
    );
  }

  await runAction({ name: "removeEmployee", returnTo }, async () => {
    // A soft delete, deliberately. assignments.employee_id is a foreign key to
    // this row, so a hard delete would either take completed work with it or be
    // refused outright — and "who did this in 2026" is exactly the history an
    // accounting firm has to keep. The row stops appearing anywhere, the login
    // is banned below, and re-inviting the same address restores it.
    await withAuth((tx) =>
      tx.user.update({
        where: { id: employee.id },
        data: { deletedAt: new Date(), status: "suspended" },
      }),
    );

    const { error } = await adminClient().auth.admin.updateUserById(employee.id, {
      ban_duration: BAN_FOREVER,
    });

    if (error) {
      logError("Could not ban a removed account at Supabase", error, { userId: employee.id });
    }
  });

  forgetCachedProfile(employee.id);
  revalidatePath(EMPLOYEES);
  revalidatePath("/management");
  logInfo("Employee removed", { actorId: actor.id, userId: employee.id });
  succeedWith(returnTo, `${employee.name} has been removed.`);
}
