// Server-side validation for assignment creation — never trust client input.
import { z } from "zod";

export const assignmentSchema = z.object({
  clientId: z.string().uuid("Invalid client"),
  serviceId: z.string().uuid("Invalid service"),
  employeeId: z.string().uuid("Invalid employee"),
  dueDate: z.string().optional().or(z.literal("")),
  priority: z.enum(["normal", "urgent"]),
});

export type AssignmentInput = z.infer<typeof assignmentSchema>;
