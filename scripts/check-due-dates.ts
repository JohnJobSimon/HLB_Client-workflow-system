// Confirms that "due today in Dubai" is never reported overdue, at any hour of
// the Gulf day, and that a deadline becomes overdue exactly at Dubai midnight.
//
// Run under both timezones — the point is that the answer must not depend on
// where the server is:
//   TZ=UTC        npx tsx scripts/check-due-dates.ts     # Vercel
//   TZ=Asia/Dubai npx tsx scripts/check-due-dates.ts     # a laptop in the UAE
//
// The legacy algorithm is reproduced below so the regression this guards
// against stays visible: it is what the file did before, and it disagrees with
// the fixed version for the first four hours of every Dubai day when the server
// runs UTC.
import { dueDateInfo } from "../src/lib/due-date";

const DUBAI_OFFSET_HOURS = 4; // UTC+4 year round; the UAE has no DST.
const HOUR_MS = 3_600_000;

// The assignment is due on this calendar day. createAssignment stores exactly
// this: `new Date("YYYY-MM-DD")`, i.e. UTC midnight of the intended day.
const DUE = new Date("2026-07-26");

// 2026-07-26 00:00 in Dubai is 2026-07-25 20:00 UTC.
const dubaiMidnight = Date.UTC(2026, 6, 26, 0, 0, 0) - DUBAI_OFFSET_HOURS * HOUR_MS;

function legacyDaysLate(dueDate: Date, now: Date): number {
  const startOfDay = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  return Math.round((startOfDay(now) - startOfDay(dueDate)) / 86_400_000);
}

function dubaiClock(instant: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dubai",
    dateStyle: "short",
    timeStyle: "short",
  }).format(instant);
}

let failures = 0;
let legacyDisagreements = 0;

console.log(`Server timezone: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
console.log(`Due date under test: ${DUE.toISOString()}\n`);

// --- Every hour of the due day in Dubai: must read "Due today", never overdue.
for (let hour = 0; hour < 24; hour += 1) {
  const now = new Date(dubaiMidnight + hour * HOUR_MS);
  const info = dueDateInfo(DUE, now);
  const legacy = legacyDaysLate(DUE, now);

  if (info.urgency === "overdue") {
    console.log(`  ✗ ${dubaiClock(now)} Dubai -> ${info.label} (must never be overdue)`);
    failures += 1;
  } else if (info.daysLate !== 0) {
    console.log(`  ✗ ${dubaiClock(now)} Dubai -> ${info.label} (expected "Due today")`);
    failures += 1;
  }

  if (legacy !== info.daysLate) {
    legacyDisagreements += 1;
    console.log(
      `  · ${dubaiClock(now)} Dubai -> fixed: "${info.label}" | legacy would have said daysLate=${legacy}`,
    );
  }
}
console.log(
  failures === 0
    ? "  ✓ all 24 hours of the due day report \"Due today\", never overdue"
    : `  ✗ ${failures} hour(s) wrong on the due day`,
);

// --- The moment it should flip: Dubai midnight starting the next day.
const justBefore = new Date(dubaiMidnight + 24 * HOUR_MS - 60_000);
const justAfter = new Date(dubaiMidnight + 24 * HOUR_MS);
const before = dueDateInfo(DUE, justBefore);
const after = dueDateInfo(DUE, justAfter);

console.log(`\n  ${dubaiClock(justBefore)} Dubai -> ${before.label}`);
console.log(`  ${dubaiClock(justAfter)} Dubai -> ${after.label}`);

if (before.urgency === "overdue") {
  console.log("  ✗ overdue one minute before the day ended");
  failures += 1;
}
if (after.urgency !== "overdue" || after.daysLate !== 1) {
  console.log("  ✗ should be exactly 1 day overdue at Dubai midnight");
  failures += 1;
} else {
  console.log("  ✓ flips to overdue exactly at Dubai midnight, not four hours late");
}

// --- The forward labels, sampled at midday Dubai so the boundary is not in play.
const midday = new Date(dubaiMidnight + 12 * HOUR_MS);
for (const [daysAhead, expected] of [
  [1, "Due tomorrow"],
  [7, "due_soon"],
  [8, "scheduled"],
] as const) {
  const future = new Date(DUE.getTime() + daysAhead * 86_400_000);
  const info = dueDateInfo(future, midday);
  const ok = expected.startsWith("Due") ? info.label === expected : info.urgency === expected;
  console.log(`  ${ok ? "✓" : "✗"} +${daysAhead}d -> ${info.urgency} / "${info.label}"`);
  if (!ok) failures += 1;
}

console.log(
  `\nLegacy algorithm disagreed on ${legacyDisagreements} of 24 hours (0 expected under Asia/Dubai, 4 under UTC).`,
);
console.log(failures === 0 ? "PASS" : `FAIL (${failures})`);
process.exit(failures === 0 ? 0 : 1);
