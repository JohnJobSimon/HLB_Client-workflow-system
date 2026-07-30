"use server";

import { revalidatePath } from "next/cache";
import {
  documentSchema,
  documentStatusUpdateSchema,
  documentUploadSchema,
} from "@/lib/validation/document";
import { getAuthUserId, withAuth } from "@/lib/current-user";
import { createClient as createSupabaseClient } from "@/lib/supabase/server";
import { failWith, runAction } from "@/lib/actions";
import { logWarn } from "@/lib/logger";
import {
  RATE_LIMITS,
  bucketFor,
  consumeRateLimit,
  retryAfterMessage,
} from "@/lib/rate-limit";

export async function addDocument(assignmentId: string, formData: FormData) {
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = documentSchema.safeParse({ assignmentId, name: formData.get("name") });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  await runAction({ name: "addDocument", returnTo }, () =>
    withAuth((tx) =>
      tx.document.create({
        data: { assignmentId: parsed.data.assignmentId, name: parsed.data.name },
      }),
    ),
  );

  revalidatePath(returnTo);
  revalidatePath("/management");
}

export async function updateDocumentStatus(
  assignmentId: string,
  documentId: string,
  status: FormDataEntryValue | null,
) {
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = documentStatusUpdateSchema.safeParse({ documentId, status });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  const document = await runAction({ name: "updateDocumentStatus", returnTo }, () =>
    withAuth((tx) =>
      tx.document.update({
        where: { id: parsed.data.documentId },
        data: { status: parsed.data.status },
      }),
    ),
  );

  revalidatePath(`/assignments/${document.assignmentId}`);
  revalidatePath("/management");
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
  const returnTo = `/assignments/${assignmentId}`;

  const parsed = documentUploadSchema.safeParse({
    assignmentId,
    documentId,
    file: formData.get("file"),
  });
  if (!parsed.success) {
    failWith(returnTo, parsed.error.issues[0].message);
  }

  // A resource limit, not a credential one: each upload is up to 25 MB of
  // billed storage and a Storage API call. Thirty an hour is far more than a
  // person attaching statements to an assignment will ever need, and it bounds
  // what a stuck retry loop — or a compromised session — can cost.
  const userId = await getAuthUserId();
  const limit = await consumeRateLimit(bucketFor.upload(userId), RATE_LIMITS.upload);

  if (!limit.allowed) {
    logWarn("Document upload throttled", { userId, assignmentId: parsed.data.assignmentId });
    failWith(returnTo, retryAfterMessage(limit.retryAfterSeconds));
  }

  const { file } = parsed.data;
  const supabase = await createSupabaseClient();
  const path = `${parsed.data.assignmentId}/${parsed.data.documentId}-${file.name}`;

  const { error: uploadError } = await supabase.storage.from("documents").upload(path, file, {
    upsert: true,
  });

  // Expected enough to be worth its own branch — most often Storage RLS
  // refusing a user who cannot see this assignment. Logged, then reported in
  // Storage's own words, which are safe to show and actually actionable.
  if (uploadError) {
    logWarn("Document upload rejected by Storage", {
      assignmentId: parsed.data.assignmentId,
      documentId: parsed.data.documentId,
      error: uploadError.message,
    });
    failWith(returnTo, uploadError.message);
  }

  await runAction({ name: "uploadDocumentFile", returnTo }, () =>
    withAuth((tx) =>
      tx.document.update({
        where: { id: parsed.data.documentId },
        data: { fileUrl: path, status: "received" },
      }),
    ),
  );

  revalidatePath(returnTo);
  revalidatePath("/management");
}
