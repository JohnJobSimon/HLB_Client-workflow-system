// Every timestamp that leaves src/lib/queries.ts inside a json_build_object
// must arrive in JavaScript as the same instant the column holds.
//
// THE BUG THIS EXISTS FOR, found while regression-checking the division
// overview. `due_date` is `timestamp` with no zone, and json_build_object
// renders it as "2026-08-07T00:00:00" — no Z and no offset. new Date() reads
// that as SERVER-LOCAL, so on a machine in Asia/Dubai it became
// 2026-08-06T20:00Z, and dueDateInfo — which reads a due date in UTC on
// purpose — then reported the day before. A deadline of 7 Aug displayed as
// "Due in 5 days · 06 Aug 2026", and something 8 days overdue as 9.
//
// It is the mirror image of the timezone bug already fixed in due-date.ts:
// that one was right on a Dubai laptop and wrong on Vercel; this one is right
// on Vercel (UTC, where the local parse happens to agree) and wrong everywhere
// else. Neither could be caught by looking at only one machine, which is why
// this script forces BOTH: it re-runs itself under TZ=UTC and TZ=Asia/Dubai and
// requires the same answer from each.
//
// The control is the whole design. Alongside the real query it parses the
// UNFIXED form of the same value — the bare column, no `at time zone` — and
// asserts that under a non-UTC zone it DISAGREES. Without that, this script
// would pass just as happily against a database with no rows, or in a world
// where the bug never existed and the assertions measure nothing.
//
// Run: npx tsx scripts/check-json-timestamps.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";

const ZONES = ["UTC", "Asia/Dubai"];

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

async function main() {
  // Re-run under each zone unless already inside one of those runs. TZ has to
  // be set before the process starts — Node reads it once.
  if (!process.env.CHECK_TZ_CHILD) {
    let allPassed = true;
    for (const timeZone of ZONES) {
      console.log(`\n=== TZ=${timeZone} ===`);
      try {
        const output = execFileSync("npx", ["tsx", "scripts/check-json-timestamps.ts"], {
          encoding: "utf8",
          env: { ...process.env, TZ: timeZone, CHECK_TZ_CHILD: "1" },
          stdio: ["ignore", "pipe", "inherit"],
        });
        process.stdout.write(output);
      } catch (error) {
        process.stdout.write((error as { stdout?: string }).stdout ?? "");
        allPassed = false;
      }
    }
    console.log(allPassed ? "\nPASS (both zones)" : "\nFAIL");
    process.exit(allPassed ? 0 : 1);
  }

  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");
  const { findDivisionOverview, findTrash, findAssignmentDetail } = await import(
    "../src/lib/queries"
  );
  const { dueDateInfo } = await import("../src/lib/due-date");

  console.log(`  (process zone: ${Intl.DateTimeFormat().resolvedOptions().timeZone})`);

  const manager = await prisma.user.findFirstOrThrow({ where: { role: "manager" } });

  // ------------------------------------------------------- the control first
  // The unfixed expression, run as a real query so this is the behaviour of
  // this database and this driver rather than a story about them.
  const [{ plain, fixed }] = await prisma.$queryRawUnsafe<{ plain: string; fixed: string }[]>(
    `select json_build_object('v', a.due_date)->>'v'                     as plain,
            json_build_object('v', a.due_date at time zone 'UTC')->>'v'  as fixed
       from public.assignments a
      where a.due_date is not null and a.deleted_at is null
      limit 1`,
  );
  const drift = new Date(fixed).getTime() - new Date(plain).getTime();
  const offsetMs = -new Date(fixed).getTimezoneOffset() * 60_000;
  assert(
    drift === offsetMs,
    "the UNFIXED expression drifts by exactly this zone's offset (control)",
    `${drift / 3_600_000}h — plain "${plain}" vs fixed "${fixed}"`,
  );

  // ----------------------------------------------------------- the real reads
  // Every assertion below compares a json_agg value against the same instant
  // read as a plain column, which the driver maps itself and which no zone can
  // affect. That is the reference, not a hardcoded date.
  const overview = await withRLS(manager.id, (tx) => findDivisionOverview(tx));

  if (overview.overdue.length === 0) {
    // Never pass by measuring nothing.
    assert(false, "there is an overdue assignment to check", "none found — cannot verify");
  } else {
    for (const assignment of overview.overdue.slice(0, 3)) {
      const column = await prisma.assignment.findUniqueOrThrow({
        where: { id: assignment.id },
        select: { dueDate: true },
      });
      assert(
        assignment.dueDate.getTime() === column.dueDate!.getTime(),
        `overdue "${assignment.clientName}" due date matches the column`,
        `${assignment.dueDate.toISOString()} vs ${column.dueDate!.toISOString()}`,
      );
      // What the manager actually reads. The label is the point of the fix.
      assert(
        dueDateInfo(assignment.dueDate).label === dueDateInfo(column.dueDate!).label,
        "…and renders the same label as the column would",
        dueDateInfo(assignment.dueDate).label,
      );
    }
  }

  const trash = await withRLS(manager.id, (tx) => findTrash(tx));
  const trashed = [...trash.clients, ...trash.assignments];
  if (trashed.length === 0) {
    console.log("  · trash is empty; deletedAt not exercised this run");
  } else {
    for (const entry of trashed.slice(0, 3)) {
      const column =
        "assignmentCount" in entry
          ? (await prisma.client.findUniqueOrThrow({
              where: { id: entry.id },
              select: { deletedAt: true },
            })).deletedAt
          : (await prisma.assignment.findUniqueOrThrow({
              where: { id: entry.id },
              select: { deletedAt: true },
            })).deletedAt;
      assert(
        entry.deletedAt.getTime() === column!.getTime(),
        "a trashed row's deletedAt matches the column",
        entry.deletedAt.toISOString(),
      );
    }
  }

  const completed = await prisma.stage.findFirst({
    where: { completedAt: { not: null }, assignment: { deletedAt: null } },
    select: { id: true, completedAt: true, assignmentId: true },
  });
  if (!completed) {
    console.log("  · no completed stage in this database; completedAt not exercised this run");
  } else {
    const detail = await withRLS(manager.id, (tx) =>
      findAssignmentDetail(tx, completed.assignmentId),
    );
    const stage = detail?.stages.find((candidate) => candidate.id === completed.id);
    assert(
      Boolean(stage?.completedAt) &&
        new Date(stage!.completedAt!).getTime() === completed.completedAt!.getTime(),
      "a stage's completedAt matches the column",
      stage?.completedAt ? new Date(stage.completedAt).toISOString() : "missing",
    );
  }

  await prisma.$disconnect();

  console.log(failures === 0 ? "  PASS" : `  FAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
