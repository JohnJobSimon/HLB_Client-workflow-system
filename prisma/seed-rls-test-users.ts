// Creates the fixed cast of test identities that the RLS checks run against.
//
//   Employee A  division 1  — owns a client + assignment + an uploaded document
//   Employee B  division 1  — same division as A, no assignment to A's client
//   Employee C  division 2  — different division entirely
//
// B is the interesting one: same-division access is the case app-code checks
// tend to get wrong, because "can see the division" and "can see this client"
// look similar until you write the policy down.
//
// Idempotent — re-running resets each password and reuses the existing rows, so
// it is safe to run whenever you need the passwords again.
//
// Run: npx tsx prisma/seed-rls-test-users.ts
//
// These accounts are for pre-production testing only. Delete them before the
// firm's real data goes in — see scripts/check-rls-multi-user.ts for the note.
import { config } from "dotenv";
import { randomBytes } from "node:crypto";

config({ path: ".env" });
config({ path: ".env.local", override: true });

export const DIVISION_ONE = "RLS Test Division 1";
export const DIVISION_TWO = "RLS Test Division 2";

export interface SeededUser {
  label: string;
  email: string;
  password: string;
  id: string;
  divisionName: string;
}

const ACCOUNTS = [
  { label: "Employee A", email: "rls-a@test.local", name: "RLS Employee A", division: DIVISION_ONE },
  { label: "Employee B", email: "rls-b@test.local", name: "RLS Employee B", division: DIVISION_ONE },
  { label: "Employee C", email: "rls-c@test.local", name: "RLS Employee C", division: DIVISION_TWO },
];

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const { prisma } = await import("../src/lib/prisma");

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );

  const divisionOne = await prisma.division.upsert({
    where: { name: DIVISION_ONE },
    update: {},
    create: { name: DIVISION_ONE },
  });
  const divisionTwo = await prisma.division.upsert({
    where: { name: DIVISION_TWO },
    update: {},
    create: { name: DIVISION_TWO },
  });
  const divisionIds: Record<string, string> = {
    [DIVISION_ONE]: divisionOne.id,
    [DIVISION_TWO]: divisionTwo.id,
  };

  const { data: existing } = await admin.auth.admin.listUsers();
  const seeded: SeededUser[] = [];

  for (const account of ACCOUNTS) {
    const password = randomBytes(12).toString("base64url");
    const found = existing?.users.find((user) => user.email === account.email);

    if (found) {
      // Reset the password and re-assert the metadata, in case a previous run
      // used a different division id.
      const { error } = await admin.auth.admin.updateUserById(found.id, {
        password,
        user_metadata: {
          name: account.name,
          role: "employee",
          division_id: divisionIds[account.division],
        },
      });
      if (error) throw error;

      // The sync trigger only fires on INSERT, so an existing public.users row
      // keeps whatever division it was first created with. Correct it here.
      await prisma.user.update({
        where: { id: found.id },
        data: { divisionId: divisionIds[account.division], name: account.name, role: "employee" },
      });

      seeded.push({ ...account, id: found.id, password, divisionName: account.division });
    } else {
      const { data, error } = await admin.auth.admin.createUser({
        email: account.email,
        password,
        email_confirm: true,
        user_metadata: {
          name: account.name,
          role: "employee",
          division_id: divisionIds[account.division],
        },
      });
      if (error) throw error;
      seeded.push({ ...account, id: data.user.id, password, divisionName: account.division });
    }
  }

  const [employeeA] = seeded;

  // A's client, in division 1. B is in the same division but holds no
  // assignment against it, which is exactly the case under test.
  const client = await prisma.client.upsert({
    where: { id: (await prisma.client.findFirst({ where: { name: "RLS Test Client (A)" } }))?.id ?? "" },
    update: { divisionId: divisionOne.id },
    create: {
      name: "RLS Test Client (A)",
      divisionId: divisionOne.id,
      onboardingApproved: true,
    },
  });

  const service = await prisma.service.findFirstOrThrow();

  let assignment = await prisma.assignment.findFirst({ where: { clientId: client.id } });
  if (!assignment) {
    assignment = await prisma.assignment.create({
      data: {
        clientId: client.id,
        serviceId: service.id,
        employeeId: employeeA.id,
        priority: "normal",
        dueDate: new Date("2026-08-15"),
      },
    });
    const templates = await prisma.stageTemplate.findMany({
      where: { serviceId: service.id },
      orderBy: { order: "asc" },
    });
    await prisma.stage.createMany({
      data: templates.map((template) => ({
        assignmentId: assignment!.id,
        name: template.name,
        order: template.order,
      })),
    });
  } else {
    assignment = await prisma.assignment.update({
      where: { id: assignment.id },
      data: { employeeId: employeeA.id },
    });
  }

  let document = await prisma.document.findFirst({ where: { assignmentId: assignment.id } });
  if (!document) {
    document = await prisma.document.create({
      data: { assignmentId: assignment.id, name: "RLS Test Trade Licence" },
    });
  }

  // Upload a real file as A, through A's own session, so Storage's RLS applies
  // exactly as it does in the app. Without a file_url the download route 404s
  // for everyone and the test would pass for the wrong reason.
  const storagePath = `${assignment.id}/${document.id}-rls-test.txt`;
  const asA = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
  const { error: signInError } = await asA.auth.signInWithPassword({
    email: employeeA.email,
    password: employeeA.password,
  });
  if (signInError) throw signInError;

  // upsert so re-running the seed overwrites the fixture in place. This needs
  // the documents_storage_update_policy migration — before it, the bucket had
  // no UPDATE policy and the second run of this seed failed, which is how the
  // broken "Replace file" button in the app was found.
  const { error: uploadError } = await asA.storage
    .from("documents")
    .upload(storagePath, new Blob(["rls test fixture"], { type: "text/plain" }), { upsert: true });
  if (uploadError) throw uploadError;

  await prisma.document.update({
    where: { id: document.id },
    data: { fileUrl: storagePath, status: "received" },
  });

  const fixture = {
    users: seeded,
    clientId: client.id,
    assignmentId: assignment.id,
    documentId: document.id,
  };

  console.log(JSON.stringify(fixture, null, 2));
  await prisma.$disconnect();
  return fixture;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
