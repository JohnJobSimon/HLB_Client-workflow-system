// Companion to seed-test-user.ts: an *employee* in the same division as the
// test manager ("General"), so the two roles can be compared side by side
// against the same clients and assignments.
//
// Why this exists as its own fixture. The RLS test users (seed-rls-test-users)
// live in their own throwaway divisions and are built for a different question
// — "can someone see work that is not theirs". This one is built for the
// ordinary case: a real employee doing real work alongside the manager, on the
// data that is already there. It is what the notes feature needed and could not
// get from the existing fixtures, because every assignment in the manager's
// division was also assigned to the manager, so "the assigned employee" and
// "a manager of the division" could never be told apart.
//
// Idempotent — re-running resets the password and re-asserts name/role/division,
// so it is safe to run whenever you need the credentials again. Not part of the
// ongoing seed; delete it once real users are provisioned.
import { config } from "dotenv";
import { randomBytes } from "node:crypto";

config({ path: ".env" });
config({ path: ".env.local" });

const EMAIL = "employee@test.local";
const NAME = "Test Employee";
const DIVISION = "General";

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const { prisma } = await import("../src/lib/prisma");

  // Same division the manager seed uses, so the manager can see and assign to
  // this person and the two accounts are directly comparable.
  const division = await prisma.division.upsert({
    where: { name: DIVISION },
    update: {},
    create: { name: DIVISION },
  });

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const password = randomBytes(12).toString("base64url");
  const metadata = { name: NAME, role: "employee", division_id: division.id };

  const { data: existing } = await admin.auth.admin.listUsers();
  const found = existing?.users.find((user) => user.email === EMAIL);

  let userId: string;

  if (found) {
    const { error } = await admin.auth.admin.updateUserById(found.id, {
      password,
      user_metadata: metadata,
    });
    if (error) throw error;

    // The auth.users -> public.users sync trigger only fires on INSERT, so an
    // existing profile row keeps whatever it was first created with. Correct it
    // here, or a re-run silently leaves the old division in place.
    await prisma.user.update({
      where: { id: found.id },
      data: { name: NAME, role: "employee", divisionId: division.id },
    });

    userId = found.id;
    console.log(`Reset password for existing user: ${EMAIL} / ${password} (id ${userId})`);
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email: EMAIL,
      password,
      email_confirm: true,
      user_metadata: metadata,
    });
    if (error) throw error;

    userId = data.user.id;
    console.log(`Created employee user: ${EMAIL} / ${password} (id ${userId})`);
  }

  const assignmentCount = await prisma.assignment.count({
    where: { employeeId: userId, deletedAt: null },
  });

  console.log(`Division: ${DIVISION} (${division.id})`);
  console.log(`Role: employee — no /management, no /trash, sees only their own assignments`);
  console.log(`Open assignments currently held: ${assignmentCount}`);

  if (assignmentCount === 0) {
    console.log(
      `\nNothing is assigned to them yet. Sign in as the manager, open a client and\n` +
        `use "New assignment" — ${NAME} now appears in the employee dropdown.`,
    );
  }

  await prisma.$disconnect();
}

main();
