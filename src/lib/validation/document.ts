// Server-side validation for document tracking — never trust client input.
import { z } from "zod";

// 25 MB: comfortably above a scanned trade licence or bank statement, and well
// below anything that would make an upload from a phone fail halfway. Supabase
// Storage enforces its own bucket limit too; this one exists so the user gets a
// readable message instead of a raw Storage error.
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// What client documents actually are: scanned paperwork and spreadsheets, not
// HTML or executables. The signed-URL download already serves files from the
// Supabase storage origin rather than this app's own origin, so this isn't
// closing a same-origin XSS path — it's stopping the bucket being used to host
// arbitrary content (a phishing page, a binary) behind a trusted-looking link.
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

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
    .refine((file) => file.size <= MAX_UPLOAD_BYTES, "File must be 25 MB or smaller")
    .refine(
      (file) => ALLOWED_UPLOAD_MIME_TYPES.has(file.type),
      "Unsupported file type. Upload a PDF, Word, Excel, or image file.",
    ),
});
