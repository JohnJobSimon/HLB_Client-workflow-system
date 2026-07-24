import { login } from "./actions";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main className="flex min-h-screen items-center justify-center p-8">
      <form action={login} className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-xl font-semibold">Sign in</h1>
        {error && (
          <p className="text-sm text-red-600">
            {error === "credentials" ? "Invalid email or password." : "Please fill in both fields."}
          </p>
        )}
        <input
          type="email"
          name="email"
          placeholder="Email"
          required
          className="rounded border px-3 py-2"
        />
        <input
          type="password"
          name="password"
          placeholder="Password"
          required
          className="rounded border px-3 py-2"
        />
        <button type="submit" className="rounded bg-neutral-900 px-3 py-2 text-white">
          Sign in
        </button>
      </form>
    </main>
  );
}
