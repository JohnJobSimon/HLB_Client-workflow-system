// Proves the rules added in 20260801100000: an employee may create assignments
// for THEMSELVES on an ONBOARDED client in their OWN division, and nothing
// else. Managers keep exactly what they had.
//
// Checked at two layers, because they fail independently and for different
// reasons:
//   DB   — withRLS() as each identity, i.e. the policies themselves. This is
//          the layer that matters: it holds even if the action is bypassed.
//   HTTP — real signed-in sessions driving the actual server action, i.e. the
//          policies plus the page gating plus createAssignment's own checks.
//
// The controls are the point. Every refusal below is paired with something that
// must SUCCEED — otherwise a typo in a fixture id would produce a clean sweep
// of denials and prove nothing at all.
//
// Fixtures are the three RLS test identities (see prisma/seed-rls-test-users.ts)
// plus two throwaway clients this script creates and deletes: one onboarded and
// one not. Everything it creates, it removes — including on failure.
//
// Requires the dev server running (default http://localhost:3117, override with
// BASE_URL). Re-runs the seed first, because it rotates the test passwords.
//
// Run: npx tsx scripts/check-employee-assignments.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";
import { createServerClient } from "@supabase/ssr";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3117";

interface Fixture {
  users: { label: string; email: string; password: string; id: string; divisionName: string }[];
  clientId: string;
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

// Returns the Postgres SQLSTATE for a refusal, or "OK" when the insert landed.
// Raw SQL rather than Prisma's create() so the policy's own 42501 is visible
// instead of a wrapped message.
type InsertOutcome = { code: string; id: string | null };

async function tryInsertAssignment(
  withRLS: typeof import("../src/lib/db").withRLS,
  actorId: string,
  clientId: string,
  serviceId: string,
  employeeId: string,
): Promise<InsertOutcome> {
  try {
    return await withRLS(actorId, async (tx) => {
      const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
        `insert into public.assignments (id, client_id, service_id, employee_id, "updatedAt")
         values (gen_random_uuid()::text, $1, $2, $3, now())
         returning id`,
        clientId,
        serviceId,
        employeeId,
      );
      return { code: "OK", id: rows[0].id };
    });
  } catch (error) {
    const message = (error as Error).message;
    const match = message.match(/Code: `(\w+)`/) ?? message.match(/\b(42501)\b/);
    return { code: match ? match[1] : "UNKNOWN", id: null };
  }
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

  const seedClient = await prisma.client.findUniqueOrThrow({ where: { id: fixture.clientId } });
  const service = await prisma.service.findFirstOrThrow({ where: { name: "VAT" } });
  const manager = await prisma.user.findFirstOrThrow({ where: { role: "manager" } });

  // Two throwaway clients in A and B's division, differing only in onboarding —
  // so the onboarding assertions cannot be confounded by anything else. Created
  // as the table owner (no RLS), which is fine: what is under test is who may
  // INSERT AN ASSIGNMENT, not who may create a client.
  const onboarded = await prisma.client.create({
    data: {
      name: "ZZ Check Client — onboarded",
      divisionId: seedClient.divisionId,
      onboardingApproved: true,
    },
  });
  const pending = await prisma.client.create({
    data: {
      name: "ZZ Check Client — onboarding pending",
      divisionId: seedClient.divisionId,
      onboardingApproved: false,
    },
  });
  const createdAssignmentIds: string[] = [];

  try {
    // ------------------------------------------------------------- DB layer
    console.log("DATABASE LAYER — withRLS() as each identity\n");

    console.log("Employee A — the new capability");
    const selfOnboarded = await tryInsertAssignment(withRLS, a.id, onboarded.id, service.id, a.id);
    if (selfOnboarded.id) createdAssignmentIds.push(selfOnboarded.id);
    // THE control for this whole file. If this one does not succeed, every
    // refusal below could be caused by a broken fixture rather than a policy.
    assert(
      selfOnboarded.code === "OK",
      "CAN create an assignment for self on an onboarded client",
      selfOnboarded.code,
    );

    // Stages are generated in the same transaction as the assignment, under a
    // separate policy (stages_insert_own_or_managers). Before this migration
    // that policy was manager-only, so the assignment insert could succeed and
    // the transaction still roll back — which is why this is asserted apart
    // from the insert above rather than assumed to follow from it.
    let stageInsert = "not attempted";
    if (selfOnboarded.id) {
      const templates = await prisma.stageTemplate.findMany({
        where: { serviceId: service.id },
        orderBy: { order: "asc" },
      });
      try {
        await withRLS(a.id, (tx) =>
          tx.stage.createMany({
            data: templates.map((template) => ({
              assignmentId: selfOnboarded.id!,
              name: template.name,
              order: template.order,
            })),
          }),
        );
        const count = await prisma.stage.count({ where: { assignmentId: selfOnboarded.id } });
        stageInsert = count === templates.length ? "OK" : `only ${count}/${templates.length}`;
      } catch (error) {
        stageInsert = (error as Error).message.match(/Code: `(\w+)`/)?.[1] ?? "FAILED";
      }
    }
    assert(stageInsert === "OK", "CAN generate that assignment's stages", stageInsert);

    const selfPending = await tryInsertAssignment(withRLS, a.id, pending.id, service.id, a.id);
    if (selfPending.id) createdAssignmentIds.push(selfPending.id);
    assert(
      selfPending.code === "42501",
      "CANNOT create on a client whose onboarding is pending",
      selfPending.code,
    );

    // The self-assign rule at the database. B is in the same division and is a
    // real, valid employee — the only thing wrong with this row is that A is
    // not B, which is exactly the rule under test.
    const assignToB = await tryInsertAssignment(withRLS, a.id, onboarded.id, service.id, b.id);
    if (assignToB.id) createdAssignmentIds.push(assignToB.id);
    assert(
      assignToB.code === "42501",
      "CANNOT assign work to another employee (B)",
      assignToB.code,
    );

    console.log("\nEmployee C (other division)");
    const crossDivision = await tryInsertAssignment(withRLS, c.id, onboarded.id, service.id, c.id);
    if (crossDivision.id) createdAssignmentIds.push(crossDivision.id);
    assert(
      crossDivision.code === "42501",
      "CANNOT create on an onboarded client in another division",
      crossDivision.code,
    );

    console.log("\nManager — regression, nothing taken away");
    const managerToA = await tryInsertAssignment(
      withRLS,
      manager.id,
      seedClient.id,
      service.id,
      a.id,
    );
    if (managerToA.id) createdAssignmentIds.push(managerToA.id);
    // The manager fixture is in a different division from the RLS test users,
    // so this must be refused for DIVISION reasons — recorded rather than
    // asserted either way, because it is the /clients-division rule, not the
    // one under test. The manager path proper is exercised over HTTP below.
    console.log(
      `  · manager (division "${manager.divisionId}") -> A's client: ${managerToA.code}` +
        " (cross-division; the real manager regression is the HTTP check)",
    );

    // -------------------------------------------------------------- HTTP layer
    console.log(`\nHTTP LAYER — real sessions against ${BASE_URL}\n`);

    const cookieA = await signIn(a.email, a.password);

    // createAssignment is a React server action, so a bare POST to the page URL
    // does not invoke it — it just re-renders the page, which looks exactly
    // like "the action ran and did nothing". The action is reached the way a
    // browser with JavaScript disabled reaches it: read the $ACTION_ID hidden
    // input Next renders inside the form, and post it back with the fields.
    // That is a genuine code path, not a test-only backdoor.
    //
    // The page carries more than one form (Sign out is in the layout), so the
    // id is taken from the fragment that also contains serviceId.
    const actionIdFor = async (cookie: string, clientId: string) => {
      const html = await (
        await fetch(`${BASE_URL}/assignments/new?clientId=${clientId}`, { headers: { cookie } })
      ).text();
      const createForm = html
        .split("<form")
        .find((fragment) => fragment.includes('name="serviceId"'));
      const id = createForm?.match(/\$ACTION_ID_[a-f0-9]+/)?.[0];
      if (!id) throw new Error("could not find the create-assignment action id in the page");
      return id;
    };

    // multipart/form-data, not urlencoded: Next renders these forms with
    // encType="multipart/form-data" and only recognises the $ACTION_ID field on
    // a multipart body. Posted as urlencoded the request is not treated as an
    // action at all — the page simply re-renders and returns 200, which is
    // indistinguishable from "the action ran and refused". That false green is
    // what the write-count assertions below exist to catch.
    const post = async (cookie: string, fields: Record<string, string>) => {
      const actionId = await actionIdFor(cookie, fields.clientId);
      const body = new FormData();
      body.set(actionId, "");
      for (const [name, value] of Object.entries(fields)) body.set(name, value);

      const response = await fetch(`${BASE_URL}/assignments/new?clientId=${fields.clientId}`, {
        method: "POST",
        headers: { cookie, origin: BASE_URL },
        body,
        redirect: "manual",
      });
      return { status: response.status, location: response.headers.get("location") ?? "" };
    };

    console.log("Employee A — page gating");
    const formOnboarded = await fetch(`${BASE_URL}/assignments/new?clientId=${onboarded.id}`, {
      headers: { cookie: cookieA },
    });
    const formOnboardedHtml = await formOnboarded.text();
    assert(
      formOnboarded.status === 200,
      "/assignments/new on an onboarded client reachable",
      `${formOnboarded.status}`,
    );
    // The employee-selector must not be rendered as a control. The hidden input
    // carrying their own id must be.
    assert(
      !formOnboardedHtml.includes('name="employeeId"><option') &&
        !/<select[^>]*name="employeeId"/.test(formOnboardedHtml),
      "employee dropdown is NOT rendered for an employee",
      /<select[^>]*name="employeeId"/.test(formOnboardedHtml) ? "select found" : "no select",
    );
    assert(
      formOnboardedHtml.includes(`name="employeeId" value="${a.id}"`),
      "hidden employeeId is the caller's own id",
      formOnboardedHtml.includes(`value="${a.id}"`) ? "present" : "missing",
    );

    const formPending = await fetch(`${BASE_URL}/assignments/new?clientId=${pending.id}`, {
      headers: { cookie: cookieA },
    });
    const formPendingHtml = await formPending.text();
    assert(
      !/<form[^>]*>[\s\S]*name="serviceId"/.test(formPendingHtml),
      "form is NOT offered on a client pending onboarding",
      /name="serviceId"/.test(formPendingHtml) ? "form present" : "no form",
    );

    console.log("\nEmployee A — the action itself");
    const before = await prisma.assignment.count();
    const forged = await post(cookieA, {
      clientId: onboarded.id,
      serviceId: service.id,
      employeeId: b.id, // forged: not the caller
      dueDate: "",
      priority: "normal",
    });
    const afterForged = await prisma.assignment.count();
    assert(
      forged.location.includes("error=") &&
        decodeURIComponent(forged.location).includes("only assign work to yourself"),
      "forged employeeId is refused with a readable message",
      decodeURIComponent(forged.location).split("error=")[1] ?? `${forged.status}`,
    );
    assert(afterForged === before, "…and wrote nothing", `${before} -> ${afterForged}`);

    const honest = await post(cookieA, {
      clientId: onboarded.id,
      serviceId: service.id,
      employeeId: a.id,
      dueDate: "",
      priority: "normal",
    });
    const createdId = honest.location.match(/\/assignments\/([0-9a-f-]{36})/)?.[1] ?? null;
    if (createdId) createdAssignmentIds.push(createdId);
    // The control for the HTTP layer: the same form, the same route, differing
    // only in employeeId, must go through.
    assert(Boolean(createdId), "honest self-assignment succeeds end to end", createdId ?? honest.location);

    if (createdId) {
      const stages = await prisma.stage.findMany({
        where: { assignmentId: createdId },
        orderBy: { order: "asc" },
        select: { name: true },
      });
      const expected = await prisma.stageTemplate.findMany({
        where: { serviceId: service.id },
        orderBy: { order: "asc" },
        select: { name: true },
      });
      assert(
        stages.length === expected.length &&
          stages.every((stage, index) => stage.name === expected[index].name),
        "stages auto-generated from the service template, in order",
        stages.map((stage) => stage.name).join(" -> ") || "none",
      );
      const owned = await withRLS(a.id, (tx) =>
        tx.assignment.findUnique({ where: { id: createdId } }),
      );
      assert(Boolean(owned), "A can see the assignment they just created", owned ? "visible" : "null");
    }

    console.log("\nManager — regression, the existing flow unchanged");
    // Same trick as the RLS seed above: the helper rotates the throwaway
    // manager's password and prints it, so the script never needs one stored.
    const managerSeed = execFileSync("npx", ["tsx", "prisma/seed-test-user.ts"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const managerPassword = managerSeed.match(/manager@test\.local \/ (\S+)/)?.[1];
    if (!managerPassword) throw new Error(`could not read manager password from:\n${managerSeed}`);
    const cookieM = await signIn("manager@test.local", managerPassword);
    const managerClient = await prisma.client.findFirstOrThrow({
      where: { divisionId: manager.divisionId, deletedAt: null, onboardingApproved: true },
    });
    const otherEmployee = await prisma.user.findFirst({
      where: { divisionId: manager.divisionId, id: { not: manager.id } },
    });
    const managerPost = await post(cookieM, {
      clientId: managerClient.id,
      serviceId: service.id,
      employeeId: (otherEmployee ?? manager).id,
      dueDate: "2026-09-30",
      priority: "urgent",
    });
    const managerCreatedId =
      managerPost.location.match(/\/assignments\/([0-9a-f-]{36})/)?.[1] ?? null;
    if (managerCreatedId) createdAssignmentIds.push(managerCreatedId);
    assert(
      Boolean(managerCreatedId),
      `manager can still assign to ${otherEmployee ? "ANOTHER employee" : "themselves"}`,
      managerCreatedId ?? managerPost.location,
    );

    if (managerCreatedId) {
      const created = await prisma.assignment.findUniqueOrThrow({
        where: { id: managerCreatedId },
        include: { stages: true },
      });
      assert(
        created.employeeId === (otherEmployee ?? manager).id,
        "…with the employee the manager chose",
        created.employeeId === (otherEmployee ?? manager).id ? "as posted" : created.employeeId,
      );
      assert(created.priority === "urgent", "…and the priority they chose", created.priority);
      assert(created.stages.length > 0, "…and its stages", `${created.stages.length}`);
    }

    // A manager creating work on a client mid-onboarding was always allowed
    // (the form warns, it does not block). This migration must not have
    // tightened it as a side effect of restricting employees.
    const managerPending = await prisma.client.create({
      data: {
        name: "ZZ Check Client — manager, pending",
        divisionId: manager.divisionId,
        onboardingApproved: false,
      },
    });
    const managerPendingInsert = await tryInsertAssignment(
      withRLS,
      manager.id,
      managerPending.id,
      service.id,
      manager.id,
    );
    if (managerPendingInsert.id) createdAssignmentIds.push(managerPendingInsert.id);
    assert(
      managerPendingInsert.code === "OK",
      "manager can still create on a client pending onboarding",
      managerPendingInsert.code,
    );
    await prisma.assignment.deleteMany({ where: { clientId: managerPending.id } });
    await prisma.client.delete({ where: { id: managerPending.id } });
  } finally {
    // Everything this script made, it removes — including after a failure, so a
    // red run does not leave rows behind that skew the next one.
    if (createdAssignmentIds.length > 0) {
      await prisma.assignment.deleteMany({ where: { id: { in: createdAssignmentIds } } });
    }
    await prisma.assignment.deleteMany({ where: { clientId: { in: [onboarded.id, pending.id] } } });
    await prisma.client.deleteMany({ where: { id: { in: [onboarded.id, pending.id] } } });
    console.log("\nThrowaway clients and assignments removed.");
  }

  console.log(failures === 0 ? "\nAll checks passed." : `\nFAIL (${failures})`);
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
