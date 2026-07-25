// Resolves the signed-in Supabase user's app profile (role, division).
// Server-side only — reads the session from cookies via the Supabase server client.
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { withRLS } from "@/lib/db";

export async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const profile = await withRLS(user.id, (tx) => tx.user.findUnique({ where: { id: user.id } }));

  if (!profile) {
    redirect("/login");
  }

  return profile;
}
