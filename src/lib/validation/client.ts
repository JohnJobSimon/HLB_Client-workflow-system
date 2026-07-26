// Server-side validation for the client form/API — never trust client input.
import { z } from "zod";

// Client ids reach actions bound on the server rather than as form fields, but
// they still round-trip through the client in the serialized action reference.
export const clientIdSchema = z.uuid("Invalid client");

export const clientSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
  divisionId: z.uuid("Invalid division"),
  trn: z.string().trim().max(50).optional().or(z.literal("")),
  contactName: z.string().trim().max(200).optional().or(z.literal("")),
  contactEmail: z.email("Invalid email").optional().or(z.literal("")),
  contactPhone: z.string().trim().max(50).optional().or(z.literal("")),
});

export type ClientInput = z.infer<typeof clientSchema>;
