// Server-side validation for document tracking — never trust client input.
import { z } from "zod";

// 25 MB: comfortably above a scanned trade licence or bank statement, and well
// below anything that would make an upload from a phone fail halfway. Supabase
// Storage enforces its own bucket limit too; this one exists so the user gets a
// readable message instead of a raw Storage error.
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const documentSchema = z.object({
  assignmentId: z.uuid("Invalid assignment"),
  name: z.string().trim().min(1, "Document name is required").max(200),
});

export const documentStatusUpdateSchema = z.object({
  documentId: z.uuid("Invalid document"),
  status: z.enum(["missing", "requested", "received", "under_review"]),
});

export const documentUploadSchema = z.object({
  assignmentId: z.uuid("Invalid assignment"),
  documentId: z.uuid("Invalid document"),
  file: z
    .instanceof(File, { message: "Choose a file to upload" })
    .refine((file) => file.size > 0, "Choose a file to upload")
    .refine((file) => file.size <= MAX_UPLOAD_BYTES, "File must be 25 MB or smaller"),
});
