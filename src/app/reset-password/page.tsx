import { redirect } from "next/navigation";
import { KeyRound } from "lucide-react";
import { setNewPassword } from "./actions";
import { AuthNotice, AuthShell } from "@/components/AuthShell";
import { Button, Field, inputClass } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";
import { MIN_PASSWORD_LENGTH } from "@/lib/validation/auth";

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; welcome?: string }>;
}) {
  const { error, welcome } = await searchParams;

  // Reached only with the session that /auth/callback established from the
  // emailed link. Someone who navigates here directly has proved nothing, and
  // is sent to ask for a link of their own.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/forgot-password?error=expired");
  }

  return (
    <AuthShell
      // Same form, two arrivals: an invited employee setting a first password
      // and someone replacing one they forgot. Calling it "new" to a person who
      // has never had one reads as a mistake, so the heading follows the route
      // they came in on.
      title={welcome ? "Set your password" : "Choose a new password"}
      subtitle={user.email ?? "Your account"}
    >
      <form action={setNewPassword} className="flex flex-col gap-4 p-6">
        {welcome && !error && (
          <AuthNotice tone="success">
            Welcome. Choose a password to finish setting up your account.
          </AuthNotice>
        )}
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        <Field label="New password">
          <input
            type="password"
            name="password"
            required
            autoFocus
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            className={inputClass}
          />
        </Field>
        <Field label="Confirm new password">
          <input
            type="password"
            name="confirmPassword"
            required
            minLength={MIN_PASSWORD_LENGTH}
            autoComplete="new-password"
            className={inputClass}
          />
        </Field>
        <p className="-mt-1 text-xs text-ink-muted">
          At least {MIN_PASSWORD_LENGTH} characters. Length matters more than symbols — a short
          phrase you will remember beats a scrambled word you will not.
        </p>
        <Button type="submit" className="mt-1 w-full">
          <KeyRound />
          Save password
        </Button>
      </form>
    </AuthShell>
  );
}
