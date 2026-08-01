// Proves who may change an existing assignment's due date and priority, and
// that nothing else about the assignment can be changed through that path.
//
// The rule under test: the assigned employee, or a manager/supervisor in the
// client's division. No migration was written for it — the claim is that
// assignments_update_own_or_managers already says exactly this, and a claim
// that a policy already covers a new write is precisely the kind of thing this
// project has been wrong about before (see 20260801100000, where "no RLS change
// needed" turned out to be three separate refusals). So it is demonstrated
// against the real database rather than read off the policy text.
//
// Two layers, which fail independently:
//   DB   — withRLS() as each identity: the policy itself, which holds even if
//          the action is bypassed entirely.
//   HTTP — a real session driving the actual server action, i.e. the policy
//          plus updateAssignmentSchedule's own read-and-404.
//
// Every refusal is paired with a success. Without that control, a wrong
// assignment id would produce a clean sweep of denials and prove nothing.
//
// Requires the dev server running (default http://localhost:3117, override with
// BASE_URL). Re-runs the RLS seed first, because it rotates the test passwords.
//
// Run: npx tsx scripts/check-assignment-schedule.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";
import { createServerClient } from "@supabase/ssr";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3117";

interface Fixture {
  users: { label: string; email: string; password: string; id: string; divisionName: string }[];
  clientId: string;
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

// The bound-argument fields carry JSON in an HTML attribute, so their values
// arrive escaped and have to be restored byte-for-byte before being posted back.
function decodeEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// The day part of a stored due date, read in UTC — the convention every read of
// this column uses (src/lib/due-date.ts), and the one the form posts back.
function storedDay(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : "none";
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

  const before = await prisma.assignment.findUniqueOrThrow({
    where: { id: fixture.assignmentId },
    select: { dueDate: true, priority: true, employeeId: true, clientId: true, serviceId: true },
  });

  // Attempts the update the action performs, and reports how many rows moved.
  // Raw SQL rather than Prisma's update() so an RLS refusal shows as 0 rows
  // rather than a wrapped "record not found" — the two are different failures.
  const trySchedule = async (actorId: string, dueDate: string | null, priority: string) => {
    try {
      return await withRLS(actorId, async (tx) => {
        const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
          `update public.assignments
             set due_date = $2::timestamp, priority = $3::"Priority", "updatedAt" = now()
           where id = $1 and deleted_at is null
           returning id`,
          fixture.assignmentId,
          dueDate,
          priority,
        );
        return { code: "OK", rows: rows.length };
      });
    } catch (error) {
      const message = (error as Error).message;
      const match = message.match(/Code: `(\w+)`/) ?? message.match(/\b(42501)\b/);
      return { code: match ? match[1] : "UNKNOWN", rows: 0 };
    }
  };

  try {
    // ------------------------------------------------------------- DB layer
    console.log("DATABASE LAYER — withRLS() as each identity\n");

    console.log("Employee A — the assigned employee");
    const own = await trySchedule(a.id, "2026-09-15", "urgent");
    // THE control for the file. Every 0-row result below is only meaningful
    // because this one moved a row through the same statement.
    assert(own.rows === 1, "CAN reschedule their own assignment", `${own.code}, ${own.rows} row(s)`);

    const afterOwn = await prisma.assignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { dueDate: true, priority: true },
    });
    assert(
      storedDay(afterOwn.dueDate) === "2026-09-15" && afterOwn.priority === "urgent",
      "the new due date and priority are what was written",
      `${storedDay(afterOwn.dueDate)} / ${afterOwn.priority}`,
    );

    // Clearing the deadline is a state the form has to be able to return to,
    // and NULL travels a different path through the policy than a value does.
    const cleared = await trySchedule(a.id, null, "normal");
    const afterCleared = await prisma.assignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { dueDate: true, priority: true },
    });
    assert(
      cleared.rows === 1 && afterCleared.dueDate === null,
      "CAN clear the due date entirely",
      `${cleared.code}, due date ${storedDay(afterCleared.dueDate)}`,
    );

    console.log("\nEmployee B (same division, no assignment for this client)");
    const asB = await trySchedule(b.id, "2027-01-01", "urgent");
    assert(asB.rows === 0, "CANNOT reschedule A's assignment", `${asB.code}, ${asB.rows} row(s)`);

    console.log("\nEmployee C (other division)");
    const asC = await trySchedule(c.id, "2027-01-01", "urgent");
    assert(asC.rows === 0, "CANNOT reschedule A's assignment", `${asC.code}, ${asC.rows} row(s)`);

    const afterRefusals = await prisma.assignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { dueDate: true, priority: true },
    });
    assert(
      afterRefusals.dueDate === null && afterRefusals.priority === "normal",
      "the row still holds what A left there (refusals wrote nothing)",
      `${storedDay(afterRefusals.dueDate)} / ${afterRefusals.priority}`,
    );

    // The rule has two halves and only one has been exercised so far. The
    // manager branch is masked in the fixtures for the same reason it was in
    // the notes check: every assignment in the manager's division is also
    // assigned to the manager, so `employee_id = auth.uid()` is already true and
    // a success would prove nothing about the division branch. It is isolated by
    // temporarily pointing one of those assignments at somebody else — the
    // policy keys off the CLIENT's division, not the employee's, so the client
    // stays where it is and only the masking goes away.
    console.log("\nManager — the division branch, isolated");
    const manager = await prisma.user.findFirstOrThrow({ where: { role: "manager" } });
    const managerAssignment = await prisma.assignment.findFirst({
      where: { employeeId: manager.id, deletedAt: null, client: { deletedAt: null } },
      select: { id: true, employeeId: true, dueDate: true, priority: true },
    });

    if (!managerAssignment) {
      console.log("  · no manager-division assignment in this database; branch not exercised");
    } else {
      // Repointed to A, who is in a different division — so the manager is now
      // demonstrably not the assigned employee.
      await prisma.assignment.update({
        where: { id: managerAssignment.id },
        data: { employeeId: a.id },
      });
      try {
        const asManager = await withRLS(manager.id, async (tx) => {
          const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
            `update public.assignments
               set due_date = $2::timestamp, priority = $3::"Priority", "updatedAt" = now()
             where id = $1 and deleted_at is null
             returning id`,
            managerAssignment.id,
            "2026-12-01",
            "urgent",
          );
          return rows.length;
        });
        assert(
          asManager === 1,
          "CAN reschedule an assignment in their division that is NOT theirs",
          `${asManager} row(s)`,
        );

        // Control: the same statement, same row, as an employee outside the
        // division — so the success above is the manager's role and not the
        // statement simply always working.
        const asOutsider = await withRLS(c.id, async (tx) => {
          const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
            `update public.assignments set priority = 'normal'::"Priority", "updatedAt" = now()
             where id = $1 and deleted_at is null returning id`,
            managerAssignment.id,
          );
          return rows.length;
        });
        assert(
          asOutsider === 0,
          "employee C cannot touch that same assignment (control)",
          `${asOutsider} row(s)`,
        );
      } finally {
        await prisma.assignment.update({
          where: { id: managerAssignment.id },
          data: {
            employeeId: managerAssignment.employeeId,
            dueDate: managerAssignment.dueDate,
            priority: managerAssignment.priority,
          },
        });
        console.log("  · manager fixture restored (employee, due date and priority)");
      }
    }

    // -------------------------------------------------------------- HTTP layer
    console.log(`\nHTTP LAYER — real sessions against ${BASE_URL}\n`);

    // updateAssignmentSchedule is a React server action: a bare POST to the page
    // re-renders it and returns 200, which is indistinguishable from "the action
    // ran and refused". It is reached the way a browser with JavaScript disabled
    // reaches it — by posting back the hidden fields Next renders inside the
    // form, as multipart (Next only honours those on a multipart body).
    //
    // Worth recording, because check-employee-assignments.ts looks for something
    // else: an UNBOUND action (createAssignment, passed straight to action=)
    // renders as a single `$ACTION_ID_<hash>` input, but a BOUND one —
    // updateAssignmentSchedule.bind(null, assignment.id), which is how every
    // action on this page is wired — renders as `$ACTION_REF_n` plus one
    // `$ACTION_n:i` per bound argument. Looking for `$ACTION_ID_` here finds
    // nothing but the layout's Sign out button. So the fields are taken
    // wholesale from the form that holds dueDate, whatever shape they are in.
    const scheduleFields = async (cookie: string, assignmentId: string) => {
      const html = await (
        await fetch(`${BASE_URL}/assignments/${assignmentId}`, { headers: { cookie } })
      ).text();
      const form = html.split("<form").find((fragment) => fragment.includes('name="dueDate"'));
      if (!form) throw new Error("could not find the schedule form in the page");

      const fields: Record<string, string> = {};
      for (const input of form.matchAll(
        /<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g,
      )) {
        fields[decodeEntities(input[1])] = decodeEntities(input[2] ?? "");
      }
      if (Object.keys(fields).length === 0) {
        throw new Error("the schedule form carried no action fields");
      }
      return fields;
    };

    const postSchedule = async (
      cookie: string,
      assignmentId: string,
      fields: Record<string, string>,
    ) => {
      const body = new FormData();
      for (const [name, value] of Object.entries(await scheduleFields(cookie, assignmentId))) {
        body.set(name, value);
      }
      for (const [name, value] of Object.entries(fields)) body.set(name, value);

      const response = await fetch(`${BASE_URL}/assignments/${assignmentId}`, {
        method: "POST",
        headers: { cookie, origin: BASE_URL },
        body,
        redirect: "manual",
      });
      return response.status;
    };

    const cookieA = await signIn(a.email, a.password);
    console.log("Employee A — through the real action");
    const posted = await postSchedule(cookieA, fixture.assignmentId, {
      dueDate: "2026-10-20",
      priority: "urgent",
    });
    const afterPost = await prisma.assignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { dueDate: true, priority: true, employeeId: true, clientId: true, serviceId: true },
    });
    assert(
      storedDay(afterPost.dueDate) === "2026-10-20" && afterPost.priority === "urgent",
      "the action saved the posted due date and priority",
      `HTTP ${posted}, ${storedDay(afterPost.dueDate)} / ${afterPost.priority}`,
    );

    // The scope of the feature, asserted rather than assumed: the action reads
    // only these two fields off the form, so extra fields on the request must
    // not move anything. This is the check that would catch someone later
    // widening the schema to assignmentSchema for convenience.
    await postSchedule(cookieA, fixture.assignmentId, {
      dueDate: "2026-10-21",
      priority: "normal",
      employeeId: b.id,
      clientId: fixture.clientId,
      serviceId: before.serviceId,
    });
    const afterExtras = await prisma.assignment.findUniqueOrThrow({
      where: { id: fixture.assignmentId },
      select: { dueDate: true, employeeId: true, clientId: true, serviceId: true },
    });
    assert(
      afterExtras.employeeId === before.employeeId &&
        afterExtras.clientId === before.clientId &&
        afterExtras.serviceId === before.serviceId,
      "a posted employeeId/clientId/serviceId is ignored (still A's, same client and service)",
      `employee ${afterExtras.employeeId === before.employeeId ? "unchanged" : "MOVED"}`,
    );
    // Paired with the row above: proves that request WAS the action running,
    // not a POST that quietly did nothing and passed the assertion for free.
    assert(
      storedDay(afterExtras.dueDate) === "2026-10-21",
      "…while the two fields it does read were saved (proves the action ran)",
      storedDay(afterExtras.dueDate),
    );

    console.log("\nEmployee B — through the real action");
    const cookieB = await signIn(b.email, b.password);
    // B cannot render A's assignment page, so there is no form to read an action
    // id from — the 404 is itself the refusal, one layer earlier than the
    // action. Asserted here so the HTTP layer states it rather than implying it.
    const pageForB = await fetch(`${BASE_URL}/assignments/${fixture.assignmentId}`, {
      headers: { cookie: cookieB },
      redirect: "manual",
    });
    assert(
      pageForB.status === 404,
      "cannot even load A's assignment page (no form, no action id)",
      `${pageForB.status}`,
    );

    // Control: B's session is live, so the 404 above is the policy and not a
    // broken sign-in.
    const dashboardB = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: cookieB },
      redirect: "manual",
    });
    assert(dashboardB.status === 200, "/dashboard 200 (session control)", `${dashboardB.status}`);
  } finally {
    // Put the fixture back exactly as it was, so the other check scripts see
    // what they expect.
    await prisma.assignment.update({
      where: { id: fixture.assignmentId },
      data: { dueDate: before.dueDate, priority: before.priority },
    });
    console.log(
      `\nFixture restored: due date ${storedDay(before.dueDate)}, priority ${before.priority}`,
    );
    await prisma.$disconnect();
  }

  console.log(failures === 0 ? "\nPASS" : `\nFAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
