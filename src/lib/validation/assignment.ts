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
