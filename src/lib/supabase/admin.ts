// The Supabase Admin API client — the only place in the app that holds the
// service_role key.
//
// READ THIS BEFORE IMPORTING IT ANYWHERE.
//
// service_role bypasses every RLS policy in the database. It is not "a more
// powerful login", it is the absence of the entire access-control layer this
// system relies on. Until the employee management module existed, no
// application code referenced this key at all and the README told deployers not
// to put it on Vercel; that is no longer true, and it is a deliberate, narrow
// exception, because creating a login, sending an invitation email, banning an
// account and revoking its sessions are operations Supabase exposes *only* to
// service_role. There is no RLS-friendly way to invite a user.
//
// What keeps that safe here:
//
//   1. `import "server-only"` below. If any client component ever pulls this
//      module into its graph — directly or through a chain of imports — the
//      build fails rather than shipping the key to a browser. That is a
//      compile-time guarantee, not a convention.
//
//   2. The key is read from SUPABASE_SERVICE_ROLE_KEY, which has no
//      NEXT_PUBLIC_ prefix, so Next will not inline it into client bundles even
//      if the guard above were removed.
//
//   3. Nothing in this file makes an authorisation decision. Every caller in
//      src/app/(app)/employees/actions.ts first proves, through an RLS-filtered
//      read, that the signed-in user is a manager/supervisor and that the
//      target user is in their division. This client is reached only after that
//      question has already been answered by the database.
//
// Rule for anyone extending this: never call an admin method with an id that
// came from a form. Look the id up under RLS first and use the row you got
// back. That is what makes a forged request fail — the lookup returns nothing,
// so there is nothing to act on.
import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: SupabaseClient | null = null;

export function adminClient(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Fail loudly and early. A missing key here means invite/suspend/remove
  // cannot work at all, and a vague "something went wrong" would send whoever
  // is on call looking in the wrong place.
  if (!key) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not set — employee management cannot reach the Supabase Admin API",
    );
  }

  cached ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: {
      // This client is never a signed-in user. Persisting or refreshing a
      // session would be meaningless and would keep state between requests on a
      // shared server process.
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return cached;
}

// Whether employee management can operate at all. The page uses this to explain
// the situation instead of showing buttons that will throw when pressed.
export function adminApiConfigured(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}
