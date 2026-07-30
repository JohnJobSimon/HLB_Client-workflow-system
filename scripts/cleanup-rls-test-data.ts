// Removes the RLS test fixtures created by prisma/seed-rls-test-users.ts.
//
// This is the last item before the firm's real data goes in. The fixtures are
// three real auth accounts with known passwords, in their own divisions, holding
// a client, an assignment, a document and an uploaded file — useful for the
// verification scripts and completely unacceptable to leave sitting next to real
// client records.
//
// It is the only script in the repo that destroys data, so:
//   - It prints what it found and stops. Nothing is deleted without --confirm.
//   - It touches only rows it can identify as fixtures: the three @test.local
//     accounts, the two "RLS Test Division" rows, and whatever clients live in
//     those divisions. A real client cannot be caught by that net unless someone
//     has filed it under a division named "RLS Test Division", which is its own
//     problem.
//   - Files go before rows, for the same reason the trash purge does it in that
//     order: Storage's policies authorise a path by looking up the assignment it
//     belongs to, so deleting the assignment first orphans the objects beyond
//     anyone's reach. (This script uses the service role, which bypasses those
//     policies — the order is kept anyway, because relying on the bypass is how
//     the next person who copies this loses the files.)
//
// Re-running prisma/seed-rls-test-users.ts recreates everything if the checks
// are needed again later, so this is reversible in the only sense that matters.
//
// Run:  npx tsx scripts/cleanup-rls-test-data.ts            (report only)
//       npx tsx scripts/cleanup-rls-test-data.ts --confirm  (delete)
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

// Duplicated from prisma/seed-rls-test-users.ts rather than imported, and that
// is deliberate: the seed calls main() at module scope, so importing its
// constants would run it — recreating the very fixtures this script exists to
// remove, and rotating three passwords on the way. Keep the two lists in step by
// hand; they have not changed since the fixtures were written.
const TEST_EMAILS = ["rls-a@test.local", "rls-b@test.local", "rls-c@test.local"];
const TEST_DIVISIONS = ["RLS Test Division 1", "RLS Test Division 2"];

const confirmed = process.argv.includes("--confirm");

async function main() {
  const { createClient } = await import("@supabase/supabase-js");
  const { prisma } = await import("../src/lib/prisma");

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );

  // ---- Find everything first, so the report and the deletion agree ----------

  const divisions = await prisma.division.findMany({
    where: { name: { in: TEST_DIVISIONS } },
    select: { id: true, name: true },
  });
  const divisionIds = divisions.map((division) => division.id);

  const clients = await prisma.client.findMany({
    where: { divisionId: { in: divisionIds } },
    select: { id: true, name: true, deletedAt: true },
  });

  const assignments = await prisma.assignment.findMany({
    where: { clientId: { in: clients.map((client) => client.id) } },
    select: { id: true },
  });

  const profiles = await prisma.user.findMany({
    where: { OR: [{ email: { in: TEST_EMAILS } }, { divisionId: { in: divisionIds } }] },
    select: { id: true, email: true },
  });

  const { data: authList, error: listError } = await admin.auth.admin.listUsers();
  if (listError) throw listError;
  const authUsers = (authList?.users ?? []).filter((user) => TEST_EMAILS.includes(user.email ?? ""));

  // Whole folders, not the paths in file_url — that also clears objects orphaned
  // by replacing a file with one of a different name.
  const storagePaths: string[] = [];
  for (const assignment of assignments) {
    const { data, error } = await admin.storage.from("documents").list(assignment.id);
    if (error) throw error;
    storagePaths.push(...(data ?? []).map((object) => `${assignment.id}/${object.name}`));
  }

  console.log("Found:");
  console.log(`  divisions        ${divisions.length}  ${divisions.map((d) => d.name).join(", ") || "—"}`);
  console.log(`  clients          ${clients.length}  ${clients.map((c) => c.name).join(", ") || "—"}`);
  console.log(`  assignments      ${assignments.length}  (stages and documents cascade with them)`);
  console.log(`  profile rows     ${profiles.length}  ${profiles.map((p) => p.email).join(", ") || "—"}`);
  console.log(`  auth accounts    ${authUsers.length}  ${authUsers.map((u) => u.email).join(", ") || "—"}`);
  console.log(`  storage objects  ${storagePaths.length}`);
  for (const path of storagePaths) {
    console.log(`                   ${path}`);
  }

  const nothingToDo =
    divisions.length === 0 &&
    clients.length === 0 &&
    profiles.length === 0 &&
    authUsers.length === 0 &&
    storagePaths.length === 0;

  if (nothingToDo) {
    console.log("\nNothing to remove — already clean.");
    await prisma.$disconnect();
    return;
  }

  if (!confirmed) {
    console.log("\nNothing deleted. Re-run with --confirm to remove all of the above.");
    await prisma.$disconnect();
    return;
  }

  // ---- Delete, files first --------------------------------------------------

  console.log("\nDeleting:");

  if (storagePaths.length > 0) {
    const { error } = await admin.storage.from("documents").remove(storagePaths);
    // Abort rather than press on. Destroying the rows now would leave the files
    // unreachable and unaccounted for, which is worse than stopping here.
    if (error) throw new Error(`Storage delete failed, nothing else removed: ${error.message}`);
    console.log(`  ✓ ${storagePaths.length} storage object(s)`);
  }

  // The client cascade takes its assignments, their stages and their documents.
  if (clients.length > 0) {
    const { count } = await prisma.client.deleteMany({
      where: { id: { in: clients.map((client) => client.id) } },
    });
    console.log(`  ✓ ${count} client(s), with assignments, stages and documents`);
  }

  for (const user of authUsers) {
    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    console.log(`  ✓ auth account ${user.email}`);
  }

  // public.users is not foreign-keyed to auth.users — the sync trigger only
  // fires on INSERT — so deleting the auth account leaves the profile row
  // behind. It has to go explicitly, and before the divisions it references.
  if (profiles.length > 0) {
    const { count } = await prisma.user.deleteMany({
      where: { id: { in: profiles.map((profile) => profile.id) } },
    });
    console.log(`  ✓ ${count} profile row(s) in public.users`);
  }

  if (divisions.length > 0) {
    const { count } = await prisma.division.deleteMany({ where: { id: { in: divisionIds } } });
    console.log(`  ✓ ${count} division(s)`);
  }

  // ---- Confirm it is actually gone -----------------------------------------

  const remainingDivisions = await prisma.division.count({ where: { name: { in: TEST_DIVISIONS } } });
  const remainingProfiles = await prisma.user.count({ where: { email: { in: TEST_EMAILS } } });
  const { data: recheck } = await admin.auth.admin.listUsers();
  const remainingAuth = (recheck?.users ?? []).filter((user) =>
    TEST_EMAILS.includes(user.email ?? ""),
  ).length;

  const clean = remainingDivisions === 0 && remainingProfiles === 0 && remainingAuth === 0;

  console.log(
    clean
      ? "\nVerified clean: no test divisions, profiles or auth accounts remain."
      : `\nSTILL PRESENT — divisions ${remainingDivisions}, profiles ${remainingProfiles}, auth ${remainingAuth}`,
  );

  await prisma.$disconnect();
  process.exit(clean ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
