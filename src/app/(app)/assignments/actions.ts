"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assignmentIdSchema, assignmentSchema } from "@/lib/validation/assignment";
import { stageUpdateSchema } from "@/lib/validation/stage";
import { clientIdSchema } from "@/lib/validation/client";
import { withAuth } from "@/lib/current-user";
import { failWith, runAction } from "@/lib/actions";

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
      withAuth(async (tx) => {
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
