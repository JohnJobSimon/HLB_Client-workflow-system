// Proves the trash rules against the real database and the running app, rather
// than trusting that the queries and the migration say the right thing.
//
// What has to hold:
//   1. A trashed client or assignment disappears from every ordinary read —
//      the client list, the client's assignments, the employee dashboard and
//      the division overview counts — and appears in the trash instead.
//   2. Only a manager or supervisor can trash or restore. For clients that is
//      the clients_write_managers policy; for assignments it is the trigger
//      from the soft_delete_trash migration, because that table's UPDATE policy
//      deliberately lets the assigned employee update their own row. The
//      employee case is the one worth having: without the trigger, an employee
//      could delete the work assigned to them.
//   3. Restoring puts it back exactly as it was.
//   4. Purging destroys the client, its assignments, stages and documents.
//
// Everything happens on a client this script creates and then purges, so no
// real record is touched. Requires the dev server running (BASE_URL, default
// http://localhost:3000).
//
// Run: npx tsx scripts/check-trash.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const EMPLOYEE_EMAIL = process.env.EMPLOYEE_EMAIL ?? "rls-a@test.local";

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

// A session without needing the password: the service role mints a magic link
// and verifyOtp exchanges it for one.
async function signIn(email: string): Promise<string> {
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw new Error(`generateLink failed for ${email}: ${error.message}`);

  const jar = new Map<string, string>();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
      },
    },
  );

  const { error: verifyError } = await supabase.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: "magiclink",
  });
  if (verifyError) throw new Error(`verifyOtp failed for ${email}: ${verifyError.message}`);

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function status(path: string, cookie: string): Promise<number> {
  const response = await fetch(`${BASE_URL}${path}`, { headers: { cookie }, redirect: "manual" });
  return response.status;
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");
  const queries = await import("../src/lib/queries");

  const manager = await prisma.user.findFirst({ where: { role: "manager" } });
  const employee = await prisma.user.findUnique({ where: { email: EMPLOYEE_EMAIL } });
  const service = await prisma.service.findFirst();

  if (!manager || !employee || !service) {
    throw new Error("Needs a manager, the RLS test employee and at least one service to exist.");
  }

  // ------------------------------------------------------------ fixture
  console.log("Creating a throwaway client to work on…\n");

  const fixture = await withRLS(manager.id, async (tx) => {
    const client = await tx.client.create({
      data: { name: "Trash check (temporary)", divisionId: manager.divisionId },
    });
    const assignment = await tx.assignment.create({
      data: {
        clientId: client.id,
        serviceId: service.id,
        employeeId: manager.id,
        priority: "normal",
      },
    });
    await tx.stage.createMany({
      data: [
        { assignmentId: assignment.id, name: "Stage one", order: 1 },
        { assignmentId: assignment.id, name: "Stage two", order: 2 },
      ],
    });
    const document = await tx.document.create({
      data: { assignmentId: assignment.id, name: "Trash check document" },
    });
    return { client, assignment, document };
  });

  const seenByManager = () =>
    withRLS(manager.id, async (tx) => ({
      client: await tx.client.findFirst({
        where: { id: fixture.client.id, deletedAt: null },
      }),
      assignments: await queries.findAssignmentsForClient(tx, fixture.client.id),
      dashboard: await queries.findOpenAssignmentsForEmployee(tx, manager.id),
      overview: await queries.findDivisionOverview(tx),
      trash: await queries.findTrash(tx),
    }));

  // ------------------------------------------------------- before deleting
  console.log("VISIBLE BEFORE DELETING\n");
  let seen = await seenByManager();
  const openBefore = seen.overview.openAssignments;

  assert(Boolean(seen.client), "client is on the client list", seen.client?.name ?? "missing");
  assert(seen.assignments.length === 1, "its assignment shows on the client", `${seen.assignments.length} row(s)`);
  assert(
    seen.dashboard.some((row) => row.id === fixture.assignment.id),
    "and on the assignee's dashboard",
    `${seen.dashboard.length} open`,
  );
  assert(
    seen.trash.clients.every((row) => row.id !== fixture.client.id),
    "nothing in the trash yet",
    `${seen.trash.clients.length} trashed client(s)`,
  );

  // ------------------------------------------------ employees may not delete
  console.log("\nEMPLOYEES CANNOT DELETE (the rule that has to hold in the database)\n");

  // The employee's own assignment: their UPDATE policy allows the row, so only
  // the trigger can refuse this one.
  const employeeAssignment = await prisma.assignment.findFirst({
    where: { employeeId: employee.id },
  });

  if (!employeeAssignment) {
    assert(false, "employee has an assignment to attempt this with", "none found");
  } else {
    let refused = "no error — THE UPDATE SUCCEEDED";
    try {
      await withRLS(employee.id, (tx) =>
        tx.assignment.update({
          where: { id: employeeAssignment.id },
          data: { deletedAt: new Date() },
        }),
      );
    } catch (error) {
      refused = (error as Error).message.split("\n").filter(Boolean).pop() ?? "refused";
    }
    assert(
      refused.includes("manager or supervisor") || refused.includes("insufficient_privilege"),
      "employee cannot trash their OWN assignment",
      refused.slice(0, 96),
    );

    const stillThere = await prisma.assignment.findUnique({
      where: { id: employeeAssignment.id },
      select: { deletedAt: true },
    });
    assert(stillThere?.deletedAt === null, "and the row is untouched", `deleted_at = ${stillThere?.deletedAt}`);
  }

  let clientRefused = "no error — THE UPDATE SUCCEEDED";
  try {
    await withRLS(employee.id, (tx) =>
      tx.client.update({ where: { id: fixture.client.id }, data: { deletedAt: new Date() } }),
    );
  } catch (error) {
    clientRefused = (error as Error).message.split("\n").filter(Boolean).pop() ?? "refused";
  }
  assert(
    clientRefused !== "no error — THE UPDATE SUCCEEDED",
    "employee cannot trash a client",
    clientRefused.slice(0, 96),
  );

  // ------------------------------------------------------------- soft delete
  console.log("\nAFTER A MANAGER MOVES THE CLIENT TO THE TRASH\n");
  await withRLS(manager.id, (tx) =>
    tx.client.update({ where: { id: fixture.client.id }, data: { deletedAt: new Date() } }),
  );

  seen = await seenByManager();
  assert(!seen.client, "client is gone from the client list", seen.client ? "still there" : "hidden");
  assert(
    !seen.dashboard.some((row) => row.id === fixture.assignment.id),
    "its assignment is off the dashboard, without being deleted itself",
    `${seen.dashboard.length} open`,
  );
  assert(
    seen.overview.openAssignments === openBefore - 1,
    "the division overview stopped counting it",
    `${openBefore} → ${seen.overview.openAssignments}`,
  );
  const trashed = seen.trash.clients.find((row) => row.id === fixture.client.id);
  assert(Boolean(trashed), "it is in the trash", trashed ? `"${trashed.name}"` : "missing");
  assert(
    trashed?.assignmentCount === 1,
    "with what restoring would bring back",
    `${trashed?.assignmentCount} assignment(s)`,
  );
  assert(
    seen.trash.assignments.every((row) => row.id !== fixture.assignment.id),
    "its assignment is not listed separately in the trash",
    `${seen.trash.assignments.length} trashed assignment(s)`,
  );

  // ----------------------------------------------------------------- restore
  console.log("\nAFTER RESTORING\n");
  await withRLS(manager.id, (tx) =>
    tx.client.update({ where: { id: fixture.client.id }, data: { deletedAt: null } }),
  );

  seen = await seenByManager();
  assert(Boolean(seen.client), "client is back on the list", seen.client?.name ?? "missing");
  assert(
    seen.dashboard.some((row) => row.id === fixture.assignment.id),
    "its assignment is back on the dashboard",
    `${seen.dashboard.length} open`,
  );
  assert(
    seen.overview.openAssignments === openBefore,
    "and back in the overview count",
    `${seen.overview.openAssignments}`,
  );
  assert(
    seen.trash.clients.every((row) => row.id !== fixture.client.id),
    "and out of the trash",
    `${seen.trash.clients.length} trashed client(s)`,
  );

  // ------------------------------------------------------------- HTTP layer
  console.log("\nHTTP LAYER\n");
  const managerCookie = await signIn(manager.email);
  const employeeCookie = await signIn(employee.email);

  assert((await status("/trash", managerCookie)) === 200, "manager gets /trash", "200 expected");
  assert((await status("/trash", employeeCookie)) === 404, "employee gets 404 on /trash", "404 expected");
  assert((await status("/dashboard", employeeCookie)) === 200, "employee's session works (control)", "200 expected");

  // ------------------------------------------------------------------ purge
  console.log("\nAFTER PURGING (the throwaway client goes for good)\n");
  await withRLS(manager.id, async (tx) => {
    await tx.assignment.deleteMany({ where: { clientId: fixture.client.id } });
    await tx.client.delete({ where: { id: fixture.client.id } });
  });

  const remains = {
    client: await prisma.client.count({ where: { id: fixture.client.id } }),
    assignment: await prisma.assignment.count({ where: { id: fixture.assignment.id } }),
    stages: await prisma.stage.count({ where: { assignmentId: fixture.assignment.id } }),
    documents: await prisma.document.count({ where: { id: fixture.document.id } }),
  };

  assert(remains.client === 0, "client is gone", `${remains.client} row(s)`);
  assert(remains.assignment === 0, "assignment is gone", `${remains.assignment} row(s)`);
  assert(remains.stages === 0, "stages went by cascade", `${remains.stages} row(s)`);
  assert(remains.documents === 0, "documents went by cascade", `${remains.documents} row(s)`);

  console.log(`\n${failures === 0 ? "PASS" : `FAIL — ${failures} check(s)`}\n`);
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main();
