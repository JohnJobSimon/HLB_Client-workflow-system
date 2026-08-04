// Proves the access rules behind /management/employees/[id] — the drill-down
// from a "Workload per employee" row.
//
// The claim this page rests on is that it needs NO new policy: RLS already
// scopes both of its reads (users_select_division_for_managers for the name,
// assignments_select_own_or_division for the list), so the page repeats no
// division rule of its own. That claim is exactly the sort this project has
// been wrong about before, so it is demonstrated rather than argued.
//
// Two layers:
//   DB   — withRLS() as each identity: what findOpenAssignmentsForEmployee
//          actually returns when one person asks for another person's list.
//   HTTP — real sessions against the running app: the canManage gate, the 404
//          for an employee outside the caller's division, and the controls that
//          stop a page-wide breakage from reading as a clean set of refusals.
//
// Requires the dev server running (default http://localhost:3117, override with
// BASE_URL). Re-runs the RLS seed first, because it rotates the test passwords.
//
// Run: npx tsx scripts/check-workload-drilldown.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";
import { createServerClient } from "@supabase/ssr";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3117";

interface Fixture {
  users: { label: string; email: string; password: string; id: string; divisionName: string }[];
  assignmentId: string;
}

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

async function signIn(email: string, password: string): Promise<string> {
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

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function status(path: string, cookie: string): Promise<number> {
  const response = await fetch(`${BASE_URL}${path}`, { headers: { cookie }, redirect: "manual" });
  return response.status;
}

async function main() {
  console.log("Seeding test identities…\n");
  const raw = execFileSync("npx", ["tsx", "prisma/seed-rls-test-users.ts"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const jsonStart = raw.lastIndexOf("\n{");
  const fixture: Fixture = JSON.parse(
    raw.slice(jsonStart === -1 ? raw.indexOf("{") : jsonStart + 1),
  );
  const [a, b, c] = fixture.users;

  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");
  const { findOpenAssignmentsForEmployee } = await import("../src/lib/queries");

  const manager = await prisma.user.findFirstOrThrow({ where: { role: "manager" } });
  // Someone the manager genuinely manages, and specifically someone who has
  // open work — the assertion below is "a manager can see a colleague's open
  // assignments", so picking a colleague who has none tests nothing and fails
  // for the wrong reason.
  //
  // This used to be a bare findFirst over the division, which happened to land
  // on a colleague with assignments. It broke the moment anyone else was added
  // to that division — and inviting people is now a two-click operation, so
  // "whoever comes back first" is no longer a safe assumption. Falls back to a
  // colleague without work, then to the manager's own row, so the file still
  // runs on a sparsely populated database; the refusal checks further down do
  // not depend on this choice.
  const withOpenWork = await prisma.user.findFirst({
    where: {
      divisionId: manager.divisionId,
      id: { not: manager.id },
      deletedAt: null,
      assignments: {
        some: { status: { not: "completed" }, deletedAt: null, client: { deletedAt: null } },
      },
    },
  });

  const managed =
    withOpenWork ??
    (await prisma.user.findFirst({
      where: { divisionId: manager.divisionId, id: { not: manager.id }, deletedAt: null },
    })) ??
    manager;

  // ------------------------------------------------------------------ DB layer
  console.log("DATABASE LAYER — withRLS() as each identity\n");

  console.log(`Manager -> ${managed.id === manager.id ? "own" : "a colleague's"} workload`);
  const managerView = await withRLS(manager.id, async (tx) => ({
    employee: await tx.user.findUnique({ where: { id: managed.id } }),
    assignments: await findOpenAssignmentsForEmployee(tx, managed.id),
  }));
  // The control for the file: if this read comes back empty, every refusal
  // below could be a broken fixture rather than a policy.
  assert(
    Boolean(managerView.employee),
    "resolves an employee in their own division",
    managerView.employee ? managerView.employee.name : "null",
  );
  assert(
    managerView.assignments.length > 0,
    "sees that employee's open assignments",
    `${managerView.assignments.length} row(s)`,
  );
  assert(
    managerView.assignments.every((assignment) => assignment.clientName.length > 0),
    "every row carries the fields the list renders (client, service, next stage)",
    managerView.assignments[0]
      ? `e.g. ${managerView.assignments[0].clientName} · ${managerView.assignments[0].serviceName}` +
          ` · next: ${managerView.assignments[0].nextStageName ?? "none"}`
      : "no rows",
  );

  console.log("\nManager -> an employee in ANOTHER division (A)");
  const crossDivision = await withRLS(manager.id, async (tx) => ({
    employee: await tx.user.findUnique({ where: { id: a.id } }),
    assignments: await findOpenAssignmentsForEmployee(tx, a.id),
  }));
  // users_select_division_for_managers is what makes this null, and the page
  // turns a null employee into a 404 — no division check of its own.
  assert(!crossDivision.employee, "cannot resolve them (404 on the page)", "null");
  assert(
    crossDivision.assignments.length === 0,
    "and sees none of their assignments",
    `${crossDivision.assignments.length} row(s)`,
  );

  console.log("\nEmployee B -> employee A's workload (same division)");
  const peerView = await withRLS(b.id, async (tx) => ({
    employee: await tx.user.findUnique({ where: { id: a.id } }),
    assignments: await findOpenAssignmentsForEmployee(tx, a.id),
  }));
  // Not a manager, so users_select_self is the only policy that applies: even a
  // colleague in the same division is invisible, and so is their work. The page
  // never gets this far — canManage stops it — but the query underneath is what
  // would leak if that gate were ever removed, so it is asserted directly.
  assert(!peerView.employee, "cannot resolve a colleague", "null");
  assert(
    peerView.assignments.length === 0,
    "and sees none of their assignments",
    `${peerView.assignments.length} row(s)`,
  );
  // Control: B's own list works, so the two nulls above are the policy rather
  // than a query that returns nothing for everyone.
  const ownList = await withRLS(b.id, async (tx) => ({
    self: await tx.user.findUnique({ where: { id: b.id } }),
    assignments: await findOpenAssignmentsForEmployee(tx, b.id),
  }));
  assert(Boolean(ownList.self), "can still resolve themselves (control)", ownList.self?.name ?? "null");

  // ---------------------------------------------------------------- HTTP layer
  console.log(`\nHTTP LAYER — real sessions against ${BASE_URL}\n`);

  // The manager fixture rotates its own password, like the RLS seed, so the
  // password is read from the seed's output rather than kept anywhere.
  const managerSeed = execFileSync("npx", ["tsx", "prisma/seed-test-user.ts"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const managerCredentials = managerSeed.match(/(\S+@\S+) \/ (\S+) \(id /);
  if (!managerCredentials) {
    throw new Error(`could not read the manager credentials from seed output:\n${managerSeed}`);
  }
  const cookieManager = await signIn(managerCredentials[1], managerCredentials[2]);

  console.log("Manager");
  const management = await status("/management", cookieManager);
  // Control: the manager gate itself works, so the 404s below are about which
  // employee was asked for and not about the role.
  assert(management === 200, "/management 200 (role control)", `${management}`);
  const own = await status(`/management/employees/${managed.id}`, cookieManager);
  assert(own === 200, "drill-down into their own division 200", `${own}`);
  const other = await status(`/management/employees/${a.id}`, cookieManager);
  assert(other === 404, "drill-down into another division's employee 404", `${other}`);
  const missing = await status("/management/employees/not-a-real-id", cookieManager);
  assert(missing === 404, "drill-down into a nonexistent employee 404", `${missing}`);

  for (const user of [a, b, c]) {
    const cookie = await signIn(user.email, user.password);
    console.log(`\n${user.label} (${user.divisionName})`);
    // Control first: the session is live, so the 404s are the role gate.
    assert(
      (await status("/dashboard", cookie)) === 200,
      "/dashboard 200 (session control)",
      `${await status("/dashboard", cookie)}`,
    );
    const drill = await status(`/management/employees/${user.id}`, cookie);
    assert(drill === 404, "drill-down 404 even for their OWN id (not a manager)", `${drill}`);
    const peer = await status(`/management/employees/${a.id}`, cookie);
    assert(peer === 404, "drill-down into A 404", `${peer}`);
  }

  await prisma.$disconnect();

  console.log(failures === 0 ? "\nPASS" : `\nFAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
