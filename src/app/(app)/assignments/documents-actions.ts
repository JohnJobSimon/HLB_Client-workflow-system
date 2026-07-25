"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { documentNameSchema, documentStatusSchema } from "@/lib/validation/document";
import { withAuth } from "@/lib/current-user";
import { createClient as createSupabaseClient } from "@/lib/supabase/server";

export async function addDocument(assignmentId: string, formData: FormData) {
  const parsed = documentNameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    redirect(`/assignments/${assignmentId}?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  await withAuth((tx) => tx.document.create({ data: { assignmentId, name: parsed.data.name } }));

  revalidatePath(`/assignments/${assignmentId}`);
}

export async function updateDocumentStatus(documentId: string, status: FormDataEntryValue | null) {
  const parsed = documentStatusSchema.safeParse(status);
  if (!parsed.success) return;

  const document = await withAuth((tx) =>
    tx.document.update({ where: { id: documentId }, data: { status: parsed.data } }),
  );

  revalidatePath(`/assignments/${document.assignmentId}`);
}

// Uploads go through the Storage API with the user's own session (not the
// Prisma/withRLS path) so Supabase Storage's own RLS policies on
// storage.objects are what actually enforces access — see the
// documents_storage_* migration.
export async function uploadDocumentFile(
  assignmentId: string,
  documentId: string,
  formData: FormData,
) {
  const file = formData.get("file");

  if (!(file instanceof File) || file.size === 0) {
    redirect(`/assignments/${assignmentId}?error=${encodeURIComponent("Choose a file to upload")}`);
  }

  const supabase = await createSupabaseClient();
  const path = `${assignmentId}/${documentId}-${file.name}`;

  const { error: uploadError } = await supabase.storage.from("documents").upload(path, file, {
    upsert: true,
  });

  if (uploadError) {
    redirect(`/assignments/${assignmentId}?error=${encodeURIComponent(uploadError.message)}`);
  }

  await withAuth((tx) =>
    tx.document.update({
      where: { id: documentId },
      data: { fileUrl: path, status: "received" },
    }),
  );

  revalidatePath(`/assignments/${assignmentId}`);
}
