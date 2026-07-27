import { login } from "./actions";
import { Button, Card, Field, inputClass } from "@/components/ui";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <span
            aria-hidden
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white shadow-sm"
          >
            CW
          </span>
          <div className="text-center">
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">Client Workflow</h1>
            <p className="mt-0.5 text-sm text-slate-500">Sign in to continue</p>
          </div>
        </div>

        <Card>
          <form action={login} className="flex flex-col gap-4 p-6">
            {error && (
              <p
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
              >
                {error === "credentials"
                  ? "Invalid email or password."
                  : "Please fill in both fields."}
              </p>
            )}
            <Field label="Email">
              <input
                type="email"
                name="email"
                required
                autoFocus
                autoComplete="email"
                className={inputClass}
              />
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
              Sign in
            </Button>
          </form>
        </Card>

        <p className="mt-6 text-center text-xs text-slate-400">
          Accounts are created by a manager — there is no self-signup.
        </p>
      </div>
    </main>
  );
}
