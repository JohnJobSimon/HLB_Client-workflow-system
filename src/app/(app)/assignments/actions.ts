"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { notFound } from "next/navigation";
import {
  assignmentIdSchema,
  assignmentNotesSchema,
  assignmentScheduleSchema,
  assignmentSchema,
} from "@/lib/validation/assignment";
import { stageUpdateSchema } from "@/lib/validation/stage";
import { clientIdSchema } from "@/lib/validation/client";
import { canManage, withAuth } from "@/lib/current-user";
import { failWith, runAction } from "@/lib/actions";

// WHO MAY CREATE AN ASSIGNMENT, and why the checks below exist in app code at
// all when RLS already enforces them.
//
// The rule: a manager or supervisor may assign work to anyone in their
// division, on any client, onboarded or not. An employee may create work only
// for THEMSELVES, and only on a client whose onboarding has been approved.
//
// The self-assign restriction is what stops the new capability turning into a
// way to put work on a colleague's plate: an employee scheduling their own VAT
// return is routine, an employee silently making someone else responsible for
// it is not — that is a manager's decision, and it is the assignment list a
// manager reads to plan the week.
//
// Both rules are enforced twice, deliberately, and the two copies are not
// equivalent. The database is the boundary: assignments_insert_self_or_managers
// (migration 20260801100000) refuses the row outright, and would still refuse
// it if this function were bypassed or a future caller forgot to check. What
// the checks here buy is a sentence the user can act on — without them a
// refusal arrives as `42501 new row violates row-level security policy`, which
// runAction correctly turns into "Something went wrong. Please try again.",
// advice that is both useless and wrong, since trying again cannot help.
export async function createAssignment(formData: FormData) {
  // The client id is echoed back in the failure redirect, so it is checked
  // before it goes anywhere near a URL.
  const clientIdField = clientIdSchema.safeParse(formData.get("clientId"));
  const newAssignmentPath = clientIdField.success
    ? `/assignments/new?clientId=${clientIdField.data}`
    : "/clients";

  const parsed = assignmentSchema.safeParse({
    clientId: formData.get("clientId"),
    serviceId: formData.get("serviceId"),
    employeeId: formData.get("employeeId"),
    dueDate: formData.get("dueDate"),
    priority: formData.get("priority"),
  });

  if (!parsed.success) {
    failWith(newAssignmentPath, parsed.error.issues[0].message);
  }

  const { clientId, serviceId, employeeId, dueDate, priority } = parsed.data;

  const assignment = await runAction(
    { name: "createAssignment", returnTo: newAssignmentPath },
    () =>
      withAuth(async (tx, user) => {
        if (!canManage(user)) {
          if (employeeId !== user.id) {
            failWith(newAssignmentPath, "You can only assign work to yourself.");
          }

          // Read the client rather than trusting the form: whether it is
          // onboarded is not something the request carries, and the page that
          // rendered the form may be stale. RLS-filtered, so an invisible
          // client is indistinguishable from a missing one — which is the
          // answer we want to give either way.
          const client = await tx.client.findFirst({
            where: { id: clientId, deletedAt: null },
            select: { onboardingApproved: true },
          });

          if (!client) {
            notFound();
          }

          if (!client.onboardingApproved) {
            failWith(
              newAssignmentPath,
              "This client's onboarding is not approved yet — a manager must approve it first.",
            );
          }
        }

        const created = await tx.assignment.create({
          data: {
            clientId,
            serviceId,
            employeeId,
            priority,
            dueDate: dueDate ? new Date(dueDate) : null,
          },
        });

        // Auto-generate stages from the service's fixed template — the only
        // source of a new assignment's stages (brief section 5, Stage 2).
        const templates = await tx.stageTemplate.findMany({
          where: { serviceId },
          orderBy: { order: "asc" },
        });

        await tx.stage.createMany({
          data: templates.map((template) => ({
            assignmentId: created.id,
            name: template.name,
            order: template.order,
          })),
        });

        return created;
      }),
  );

  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/dashboard");
  revalidatePath("/management");
  redirect(`/assignments/${assignment.id}`);
}

// As with clients, this stamps deleted_at rather than destroying anything: the
// assignment keeps its stages and documents and can be restored from /trash.
//
// The assignments UPDATE policy lets the assigned employee update their own
// row, so unlike clients the restriction to managers/supervisors cannot come
// from the policy — a BEFORE UPDATE trigger enforces it instead (see the
// soft_delete_trash migration).
export async function moveAssignmentToTrash(assignmentId: string) {
  const parsedId = assignmentIdSchema.safeParse(assignmentId);
  if (!parsedId.success) {
    failWith("/dashboard", parsedId.error.issues[0].message);
  }
  const id = parsedId.data;

  const assignment = await runAction(
    { name: "moveAssignmentToTrash", returnTo: `/assignments/${id}` },
    () =>
      withAuth((tx) =>
        tx.assignment.update({ where: { id }, data: { deletedAt: new Date() } }),
      ),
  );

  redirect(`/clients/${assignment.clientId}`);
}

// Free-text notes on an assignment.
//
// WHO MAY EDIT, and why the check looks like this.
//
// The rule is "the assigned employee, or a manager/supervisor in that client's
// division". That rule already exists, once, as two Postgres policies with an
// identical predicate:
//
//   assignments_select_own_or_division  (read)
//   assignments_update_own_or_managers  (write)
//
// Because the predicates match, "can see this assignment" and "may edit this
// assignment" are the same question, and the RLS-filtered read below *is* the
// permission check — it does not restate the division rule, it asks the
// database the rule it already holds. Writing `employeeId === user.id ||
// canManage(user)` here instead would put a second copy of that logic in the
// app, and a copy is the thing that drifts.
//
// The database stays the real boundary either way: the UPDATE runs under the
// write policy, so an unauthorised caller is refused there even if this check
// were wrong. What the check buys is a truthful 404 instead of a bare
// "0 rows updated" surfacing as "Something went wrong".
export async function updateAssignmentNotes(assignmentId: string, formData: FormData) {
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = assignmentNotesSchema.safeParse({
    assignmentId,
    notes: formData.get("notes"),
  });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  // Trailing whitespace from a textarea is noise, and an all-whitespace note is
  // an empty one. Empty is stored as NULL so "no note" has a single
  // representation rather than "" and NULL meaning the same thing.
  const trimmed = parsed.data.notes.trim();
  const notes = trimmed === "" ? null : trimmed;

  await runAction({ name: "updateAssignmentNotes", returnTo }, () =>
    withAuth(async (tx) => {
      const existing = await tx.assignment.findFirst({
        where: { id: parsed.data.assignmentId, deletedAt: null },
        select: { notes: true },
      });

      // Invisible under RLS, or in the trash. Same answer the detail page gives
      // for an assignment the caller may not see, so this reveals nothing about
      // whether it exists.
      if (!existing) {
        notFound();
      }

      // notesUpdatedAt means "when the note last changed", so re-saving
      // identical text must not move it — otherwise opening the page and
      // clicking Save would rewrite history that did not happen. Clearing a
      // note *is* a change and does stamp it, which is why the page keys "no
      // notes yet" off the timestamp being null rather than off notes itself.
      if (existing.notes === notes) {
        return;
      }

      await tx.assignment.update({
        where: { id: parsed.data.assignmentId },
        data: { notes, notesUpdatedAt: new Date() },
      });
    }),
  );

  // Only the page being looked at. /dashboard and /management do not show notes
  // and are dynamic anyway — see the note on updateStageStatus below.
  revalidatePath(returnTo);
}

// The due date and priority of an existing assignment.
//
// WHAT MAY CHANGE, and what may not. Only these two. A deadline gets pushed and
// a job becomes urgent — those are ordinary facts about work in progress. Which
// client it is for, which service it is, and whose job it is are decisions made
// when the assignment is created: the client and service fix the stage list
// that has already been generated and partly completed, and re-pointing
// employee_id is how work would quietly land on someone else's plate, which is
// the same thing createAssignment refuses to let an employee do. Changing any
// of those is deleting this assignment and creating another one, and the trash
// makes that possible without pretending it was an edit.
//
// WHO MAY EDIT: the assigned employee, or a manager/supervisor in the client's
// division — the same rule as the notes below, enforced the same way and for
// the same reason. The RLS-filtered read *is* the permission check, because
// assignments_select_own_or_division and assignments_update_own_or_managers
// carry an identical predicate; restating it here as `employeeId === user.id ||
// canManage(user)` would put a second copy of the division rule in the app.
// The UPDATE still runs under the write policy, so the database remains the
// boundary — see updateAssignmentNotes for the full argument.
//
// The soft-delete trigger (20260727120000) is not in the way: it raises only
// when deleted_at itself changes, so an employee rescheduling their own work
// does not trip it.
export async function updateAssignmentSchedule(assignmentId: string, formData: FormData) {
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = assignmentScheduleSchema.safeParse({
    assignmentId,
    dueDate: formData.get("dueDate"),
    priority: formData.get("priority"),
  });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  // An empty date field clears the deadline. new Date("YYYY-MM-DD") is UTC
  // midnight per spec, which is the convention every read of this column
  // assumes (see src/lib/due-date.ts) and the same one createAssignment uses.
  const dueDate = parsed.data.dueDate === "" ? null : new Date(parsed.data.dueDate);

  await runAction({ name: "updateAssignmentSchedule", returnTo }, () =>
    withAuth(async (tx) => {
      const existing = await tx.assignment.findFirst({
        where: { id: parsed.data.assignmentId, deletedAt: null },
        select: { id: true },
      });

      // Invisible under RLS, or in the trash — the same 404 the detail page
      // gives, so this reveals nothing about whether it exists.
      if (!existing) {
        notFound();
      }

      await tx.assignment.update({
        where: { id: parsed.data.assignmentId },
        data: { dueDate, priority: parsed.data.priority },
      });
    }),
  );

  // Only the page being looked at, as with the note below: /dashboard and
  // /management are dynamic and re-render on navigation anyway.
  revalidatePath(returnTo);
}

// assignmentId is bound only so a failure can send the user back to the page
// they were on; which assignment the stage belongs to is read from the update.
export async function updateStageStatus(
  assignmentId: string,
  stageId: string,
  status: FormDataEntryValue | null,
) {
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = stageUpdateSchema.safeParse({ stageId, status });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  const stage = await runAction({ name: "updateStageStatus", returnTo }, () =>
    withAuth((tx) =>
      tx.stage.update({
        where: { id: parsed.data.stageId },
        data: {
          status: parsed.data.status,
          // completedAt tracks only the current state — reverting a stage out
          // of "completed" clears it rather than leaving a stale timestamp.
          completedAt: parsed.data.status === "completed" ? new Date() : null,
        },
      }),
    ),
  );

  // Only the page the user is looking at. /dashboard and /management are
  // dynamic routes with nothing cached server-side, so they are rendered afresh
  // whenever someone navigates to them; revalidating them here bought no
  // freshness and made the router immediately re-fetch both (plus the client
  // page), three extra renders per stage change, measured at 230-540ms each.
  revalidatePath(`/assignments/${stage.assignmentId}`);
}
