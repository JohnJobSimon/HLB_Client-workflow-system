"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assignmentSchema } from "@/lib/validation/assignment";
import { withAuth } from "@/lib/current-user";

export async function createAssignment(formData: FormData) {
  const parsed = assignmentSchema.safeParse({
    clientId: formData.get("clientId"),
    serviceId: formData.get("serviceId"),
    employeeId: formData.get("employeeId"),
    dueDate: formData.get("dueDate"),
    priority: formData.get("priority"),
  });

  if (!parsed.success) {
    redirect(
      `/assignments/new?clientId=${formData.get("clientId")}&error=${encodeURIComponent(parsed.error.issues[0].message)}`,
    );
  }

  const { clientId, serviceId, employeeId, dueDate, priority } = parsed.data;

  const assignment = await withAuth(async (tx) => {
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
  });

  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/dashboard");
  redirect(`/assignments/${assignment.id}`);
}

export async function updateStageStatus(
  stageId: string,
  status: "pending" | "in_progress" | "completed",
) {
  const stage = await withAuth((tx) =>
    tx.stage.update({
      where: { id: stageId },
      data: {
        status,
        // completedAt tracks only the current state — reverting a stage out of
        // "completed" clears it rather than leaving a stale timestamp.
        completedAt: status === "completed" ? new Date() : null,
      },
    }),
  );

  revalidatePath(`/assignments/${stage.assignmentId}`);
  revalidatePath("/dashboard");
}
