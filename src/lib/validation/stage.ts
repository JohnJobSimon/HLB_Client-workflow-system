// Server-side validation for stage status updates — never trust client input.
// The stage id is bound into the action on the server, but it still round-trips
// through the client as part of the serialized action reference, so it is
// validated like any other input.
import { z } from "zod";

export const stageUpdateSchema = z.object({
  stageId: z.uuid("Invalid stage"),
  status: z.enum(["pending", "in_progress", "completed"]),
});
