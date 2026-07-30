// Server-side validation for the signed-out auth flows — never trust client input.
import { z } from "zod";

export const passwordResetRequestSchema = z.object({
  email: z.email("Enter a valid email address"),
});

// 12 characters, no composition rules. Length is the property that actually
// resists guessing, and character-class requirements mostly produce
// "Password1!" — which is shorter, more predictable, and more likely to be
// written on a sticky note. Supabase's own floor is 6, so this is ours.
export const MIN_PASSWORD_LENGTH = 12;

export const newPasswordSchema = z
  .object({
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
      .max(72, "Use 72 characters or fewer"),
    confirmPassword: z.string(),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "The two passwords do not match",
    path: ["confirmPassword"],
  });

// The link Supabase emails carries either a token hash (its default template)
// or a PKCE code, depending on how the project is configured. Both are handled;
// this bounds what the `type` parameter is allowed to be.
export const otpTypeSchema = z.enum(["recovery", "invite", "signup", "email", "magiclink"]);
