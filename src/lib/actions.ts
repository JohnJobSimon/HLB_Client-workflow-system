// Shared plumbing for server actions: how a failure reaches the user.
//
// Two kinds of failure, deliberately handled differently:
//   - Ones we anticipated (validation, a missing file) — the message is ours,
//     so it is safe to show and it tells the user what to fix.
//   - Ones we did not — logged in full server-side, shown as one generic
//     sentence. Postgres errors name tables, columns and RLS policies; that
//     detail belongs in the log, not in a banner.
//
// Pages read the message back off the `error` query param and render it in
// their banner, which is why failure is a redirect rather than a return value.
import { redirect, unstable_rethrow } from "next/navigation";
import { logError } from "./logger";

export function failWith(returnTo: string, message: string): never {
  const separator = returnTo.includes("?") ? "&" : "?";
  redirect(`${returnTo}${separator}error=${encodeURIComponent(message)}`);
}

export async function runAction<T>(
  { name, returnTo }: { name: string; returnTo: string },
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    // redirect() and notFound() signal by throwing — they are control flow,
    // not failures, and must not be swallowed here.
    unstable_rethrow(error);
    logError("Server action failed", error, { action: name });
    failWith(returnTo, "Something went wrong. Please try again.");
  }
}
