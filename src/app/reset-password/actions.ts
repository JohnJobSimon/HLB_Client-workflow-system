"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logInfo, logWarn } from "@/lib/logger";
import { newPasswordSchema } from "@/lib/validation/auth";

export async function setNewPassword(formData: FormData) {
  const parsed = newPasswordSchema.safeParse({
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    redirect(`/reset-password?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  }

  const supabase = await createClient();

  // The recovery link established a session before this page rendered, so the
  // identity is already settled — updateUser changes the password of whoever
  // that session belongs to. There is no "old password" field for the same
  // reason: possession of the emailed link is what was proved.
  const {
    data: { user },
    error: readError,
  } = await supabase.auth.getUser();

  if (readError || !user) {
    redirect("/forgot-password?error=expired");
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });

  if (error) {
    logWarn("Password update rejected", { userId: user.id, reason: error.message });
    // Supabase's own wording here is safe to show and actionable — it is about
    // the password just typed, not about the account.
    redirect(`/reset-password?error=${encodeURIComponent(error.message)}`);
  }

  logInfo("Password changed", { userId: user.id });

  // Sign out everywhere. If the reset was prompted by a suspicion that someone
  // else had the old password, leaving their session alive would defeat the
  // whole exercise — signOut defaults to global scope, which revokes every
  // refresh token for this user, including the recovery session we are in.
  await supabase.auth.signOut();

  redirect("/login?reset=done");
}
