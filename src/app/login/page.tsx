import { login } from "./actions";
import { Button, Card, Field, inputClass } from "@/components/ui";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-lg font-semibold text-slate-900">Client Workflow</h1>
        <p className="mb-6 text-center text-sm text-slate-500">Sign in to continue</p>

        <Card>
          <form action={login} className="flex flex-col gap-4 p-5">
            {error && (
              <p className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {error === "credentials"
                  ? "Invalid email or password."
                  : "Please fill in both fields."}
              </p>
            )}
            <Field label="Email">
              <input type="email" name="email" required autoComplete="email" className={inputClass} />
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
            <Button type="submit">Sign in</Button>
          </form>
        </Card>

        <p className="mt-4 text-center text-xs text-slate-400">
          Accounts are created by a manager — there is no self-signup.
        </p>
      </div>
    </main>
  );
}
