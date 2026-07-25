// One-off helper for manual Stage 1 testing: creates/resets a division and a
// manager account via the Supabase Admin API (service role key), so there's a
// way to log in before any in-app user-management UI exists. Not part of the
// ongoing seed — safe to delete once real users are provisioned.
import { config } from "dotenv";
import { randomBytes } from "node:crypto";

config({ path: ".env" });
config({ path: ".env.local" });

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const { prisma } = await import("../src/lib/prisma");

  const division = await prisma.division.upsert({
    where: { name: "General" },
    update: {},
    create: { name: "General" },
  });

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const email = "manager@test.local";
  const password = randomBytes(12).toString("base64url");

  const { data: existing } = await admin.auth.admin.listUsers();
  const existingUser = existing?.users.find((u) => u.email === email);

  if (existingUser) {
    const { error } = await admin.auth.admin.updateUserById(existingUser.id, { password });
    if (error) {
      console.error(error);
      process.exit(1);
    }
    console.log(`Reset password for existing user: ${email} / ${password} (id ${existingUser.id})`);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: "Test Manager", role: "manager", division_id: division.id },
    });

    if (error) {
      console.error(error);
      process.exit(1);
    }

    console.log(`Created manager user: ${email} / ${password} (id ${data.user.id})`);
  }

  await prisma.$disconnect();
}

main();