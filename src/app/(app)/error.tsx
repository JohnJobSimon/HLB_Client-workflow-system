// Error boundary for every signed-in page. Without it, a throw in a server
// component gives the user a blank screen in production.
//
// The message is deliberately generic — the real one is already in the server
// log via instrumentation.ts, and Postgres/RLS errors name internals. The
// digest is Next's own id for that log line, so a user reporting a problem can
// quote it and we can find the exact request.
"use client";

import { Button, Card } from "@/components/ui";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <span
        aria-hidden
        className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-lg text-rose-600"
      >
        !
      </span>
      <h1 className="mt-4 text-base font-semibold text-slate-900">Something went wrong</h1>
      <p className="mt-1.5 text-sm text-slate-500">
        This page could not be loaded. Trying again usually works; if it does not, pass the
        reference below to whoever supports this system.
      </p>
      {error.digest && (
        <p className="mt-4 font-mono text-xs text-slate-400">Reference: {error.digest}</p>
      )}
      <div className="mt-6">
        <Button onClick={reset}>Try again</Button>
      </div>
    </Card>
  );
}
