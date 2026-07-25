import { z } from "zod";

export const documentNameSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(200),
});

export const documentStatusSchema = z.enum(["missing", "requested", "received", "under_review"]);
