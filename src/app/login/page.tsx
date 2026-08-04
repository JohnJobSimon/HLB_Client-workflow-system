import Link from "next/link";
import { LogIn } from "lucide-react";
import { login } from "./actions";
import { AuthNotice, AuthShell } from "@/components/AuthShell";
import { Button, Field, inputClass } from "@/components/ui";

// "wait" carries the throttle window in whole minutes. It is read back off the
// URL, so it is treated as untrusted: anything that is not a small positive
// number falls back to the generic wording rather than being echoed into the
// page.
function throttleMessage(wait?: string): string {
  const minutes = Number(wait);

  return Number.isInteger(minutes) && minutes > 0 && minutes <= 120
    ? `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`
    : "Too many attempts. Please try again later.";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; wait?: string; reset?: string }>;
}) {
  const { error, wait, reset } = await searchParams;

  return (
    <AuthShell
      title="Client Workflow"
      subtitle="Sign in to continue"
      footer="Accounts are created by a manager — there is no self-signup."
    >
      <form action={login} className="flex flex-col gap-4 p-6">
        {reset === "done" && (
          <AuthNotice tone="success">
            Your password has been changed. Sign in with it below.
          </AuthNotice>
        )}
        {error && (
          <AuthNotice tone="error">
            {error === "credentials"
              ? "Invalid email or password."
              : error === "throttled"
                ? throttleMessage(wait)
                : // Deliberately says who to contact rather than only what is
                  // wrong: a suspended employee cannot resolve this themselves,
                  // and without a next step the natural response is to keep
                  // retrying a password that will never work.
                  error === "suspended"
                  ? "This account has been suspended. Please contact your manager."
                  : "Please fill in both fields."}
          </AuthNotice>
        )}
        <Field label="Email">
          <input type="email" name="email" required autoFocus autoComplete="email" className={inputClass} />
        </Field>
        <Field label="Password">
          <input
            type="password"
            name="password"
            required
            autoComplete="current-password"
            className={inputClass}
          />
        </Field>
        <Button type="submit" className="mt-1 w-full">
          <LogIn />
          Sign in
        </Button>
        <Link
          href="/forgot-password"
          className="text-center text-sm text-primary underline underline-offset-2 hover:text-primary-hover"
        >
          Forgot your password?
        </Link>
      </form>
    </AuthShell>
  );
}
