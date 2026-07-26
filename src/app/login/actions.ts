"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logWarn } from "@/lib/logger";

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export async function login(formData: FormData) {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    redirect("/login?error=invalid");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    // Logged so a burst of failures against one account is visible. The email
    // is enough to investigate; the password never leaves this function.
    logWarn("Failed sign-in", { email: parsed.data.email, reason: error.message });
    redirect("/login?error=credentials");
  }

  redirect("/clients");
}
