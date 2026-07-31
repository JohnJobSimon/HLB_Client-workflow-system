import Link from "next/link";
import { Mail } from "lucide-react";
import { requestPasswordReset } from "./actions";
import { AuthNotice, AuthShell } from "@/components/AuthShell";
import { Button, Field, inputClass } from "@/components/ui";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { sent, error } = await searchParams;

  if (sent) {
    return (
      <AuthShell
        title="Check your email"
        subtitle="A reset link is on its way"
        footer={<Link href="/login" className="text-primary underline underline-offset-2 hover:text-primary-hover">Back to sign in</Link>}
      >
        <div className="flex flex-col gap-4 p-6">
          <AuthNotice tone="success">
            If that address has an account, a link to choose a new password has been sent to it. The
            link is valid for one hour.
          </AuthNotice>
          <p className="text-sm text-ink-muted">
            Nothing arrived? Check the spam folder, then ask a manager to confirm the address on your
            account.
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Reset your password"
      subtitle="We'll email you a link"
      footer={<Link href="/login" className="text-primary underline underline-offset-2 hover:text-primary-hover">Back to sign in</Link>}
    >
      <form action={requestPasswordReset} className="flex flex-col gap-4 p-6">
        {error === "expired" && (
          <AuthNotice tone="error">
            That link has expired or has already been used. Request a new one below.
          </AuthNotice>
        )}
        {error === "invalid" && <AuthNotice tone="error">Enter a valid email address.</AuthNotice>}
        <Field label="Email">
          <input type="email" name="email" required autoFocus autoComplete="email" className={inputClass} />
        </Field>
        <Button type="submit" className="mt-1 w-full">
          <Mail />
          Send reset link
        </Button>
      </form>
    </AuthShell>
  );
}
