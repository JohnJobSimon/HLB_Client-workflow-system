// Server-side validation for assignment creation — never trust client input.
import { z } from "zod";

// Bound into the trash actions on the server, but it still round-trips through
// the client in the serialized action reference, so it is checked like any
// other input.
export const assignmentIdSchema = z.uuid("Invalid assignment");

export const assignmentSchema = z.object({
  clientId: z.uuid("Invalid client"),
  serviceId: z.uuid("Invalid service"),
  employeeId: z.uuid("Invalid employee"),
  // The date input posts YYYY-MM-DD; anything else would silently become an
  // Invalid Date once handed to new Date(), so it is rejected here instead.
  dueDate: z.iso.date("Invalid due date").optional().or(z.literal("")),
  priority: z.enum(["normal", "urgent"]),
});

export type AssignmentInput = z.infer<typeof assignmentSchema>;

// A ceiling, not a feature: notes are a paragraph of context, and without a
// bound a single request could push an arbitrary amount of text into the row.
// The textarea carries the same number as maxLength so the limit is visible
// before submitting, but that attribute is a client-side courtesy — this is the
// check that decides.
export const MAX_NOTES_LENGTH = 2000;

export const assignmentNotesSchema = z.object({
  assignmentId: z.uuid("Invalid assignment"),
  // An absent field would mean the form did not post what we expect, which is a
  // different thing from an empty note; coerce nothing, just require a string.
  notes: z
    .string({ message: "Notes must be text." })
    .max(MAX_NOTES_LENGTH, `Notes must be ${MAX_NOTES_LENGTH} characters or fewer.`),
});
