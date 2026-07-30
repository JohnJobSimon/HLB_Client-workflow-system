// Proves the rate limiter against the real database, rather than trusting that
// the SQL in src/lib/rate-limit.ts says what it means.
//
// What has to hold:
//   1. A budget is spent, refused past its limit, and forgiven when cleared.
//   2. Checking a budget does not spend it. This is the difference between a
//      limiter and a lockout: login checks before every attempt but records
//      only failures, so signing in correctly every morning must cost nothing.
//   3. Rows that have aged out of the window stop counting AND get deleted, so
//      the table stays proportional to current activity with no scheduled job.
//   4. The exact sequence the login action performs — check, five failures,
//      check — refuses the sixth attempt.
//   5. The `authenticated` role cannot read the table at all. It records who
//      has been trying to sign in and when; the app's own users have no
//      business reading it, and this is the control that says so out loud.
//
// Everything runs on bucket names unique to this run, so nothing a real user
// has done is read or destroyed. The rows created are deleted at the end.
//
// Run: npx tsx scripts/check-rate-limits.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { randomUUID } from "node:crypto";

// Loaded inside main(), and this is load-bearing: ES module imports are hoisted
// above every statement in the file, so a static import would construct the
// Prisma client — which reads DATABASE_URL at module scope — before the dotenv
// calls above have run. It then connects to a database named after the local
// user and fails with "database does not exist", which reads like a broken
// machine rather than an import-order problem.
type PrismaModule = typeof import("../src/lib/prisma");
type DbModule = typeof import("../src/lib/db");
type RateLimitModule = typeof import("../src/lib/rate-limit");

let prisma: PrismaModule["prisma"];
let withRLS: DbModule["withRLS"];
let rateLimit: RateLimitModule;

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

const runId = randomUUID();
const consumeBucket = `test:consume:${runId}`;
const windowBucket = `test:window:${runId}`;
const loginEmail = `throttle-probe-${runId}@test.local`;
const testIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;

const smallRule = { limit: 3, windowSeconds: 900 };

async function countRows(bucket: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    select count(*)::int as count from rate_limit_events where bucket = ${bucket}`;
  return rows[0]?.count ?? 0;
}

async function checkConsume() {
  console.log("\nconsumeRateLimit — check and record in one statement");

  const results: boolean[] = [];
  for (let attempt = 0; attempt < 4; attempt += 1) {
    results.push((await rateLimit.consumeRateLimit(consumeBucket, smallRule)).allowed);
  }

  assert(
    results.slice(0, 3).every(Boolean),
    "the first three calls are allowed",
    `allowed = ${results.slice(0, 3).join(", ")}`,
  );
  assert(results[3] === false, "the fourth call is refused", `allowed = ${results[3]}`);

  await rateLimit.clearRateLimitHits([consumeBucket]);
  const afterClear = await rateLimit.consumeRateLimit(consumeBucket, smallRule);
  assert(
    afterClear.allowed,
    "clearing the bucket restores the budget",
    `allowed = ${afterClear.allowed}`,
  );
}

async function checkCheckingDoesNotSpend() {
  console.log("\ncheckRateLimits — reads the budget without spending it");

  const before = await countRows(windowBucket);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await rateLimit.checkRateLimits([{ bucket: windowBucket, rule: smallRule }]);
  }
  const after = await countRows(windowBucket);

  assert(
    before === 0 && after === 0,
    "five checks record nothing",
    `rows before = ${before}, after = ${after}`,
  );

  // The control: without this, the assertion above would also pass if
  // checkRateLimits were quietly broken and counting nothing at all.
  await rateLimit.recordRateLimitHits([windowBucket, windowBucket, windowBucket]);
  const spent = await rateLimit.checkRateLimits([{ bucket: windowBucket, rule: smallRule }]);
  assert(
    !spent.allowed,
    "three recorded hits do exhaust the same budget",
    `allowed = ${spent.allowed}`,
  );
}

async function checkWindowExpiry() {
  console.log("\nWindow expiry — old rows stop counting and are purged");

  // Backdated by hand. Waiting fifteen real minutes to observe this is not a
  // test anybody would run.
  await prisma.$executeRaw`
    insert into rate_limit_events (bucket, occurred_at)
    values (${windowBucket}, now() - interval '2 hours')`;

  const beforeCheck = await countRows(windowBucket);
  const result = await rateLimit.checkRateLimits([{ bucket: windowBucket, rule: smallRule }]);
  const afterCheck = await countRows(windowBucket);

  assert(
    beforeCheck === 4 && afterCheck === 3,
    "the aged row is deleted by the next check",
    `rows before = ${beforeCheck}, after = ${afterCheck}`,
  );
  assert(
    !result.allowed,
    "and the three rows still inside the window are unaffected",
    `allowed = ${result.allowed}`,
  );
}

// Reproduces src/app/login/actions.ts exactly: check first, record only on a
// failed attempt, clear on success.
async function checkLoginSequence() {
  console.log("\nLogin sequence — five wrong passwords, then refusal");

  const emailBucket = rateLimit.bucketFor.loginEmail(loginEmail);
  const ipBucket = rateLimit.bucketFor.loginIp(testIp);
  const budgets = [
    { bucket: emailBucket, rule: rateLimit.RATE_LIMITS.loginEmail },
    { bucket: ipBucket, rule: rateLimit.RATE_LIMITS.loginIp },
  ];

  const outcomes: boolean[] = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const limit = await rateLimit.checkRateLimits(budgets);
    outcomes.push(limit.allowed);
    if (limit.allowed) {
      await rateLimit.recordRateLimitHits([emailBucket, ipBucket]);
    }
  }

  assert(
    outcomes.slice(0, 5).every(Boolean),
    "attempts one to five reach Supabase",
    `allowed = ${outcomes.slice(0, 5).join(", ")}`,
  );
  assert(
    outcomes[5] === false,
    "attempt six is refused before it gets there",
    `allowed = ${outcomes[5]}`,
  );

  const refusal = await rateLimit.checkRateLimits(budgets);
  assert(
    refusal.exceeded === emailBucket,
    "the per-email budget is what ran out, not the per-IP one",
    `exceeded = ${refusal.exceeded}`,
  );

  // A correct password forgives the fumbles that came before it.
  await rateLimit.clearRateLimitHits([emailBucket]);
  const afterSuccess = await rateLimit.checkRateLimits(budgets);
  assert(
    afterSuccess.allowed,
    "a successful sign-in clears the email budget",
    `allowed = ${afterSuccess.allowed}`,
  );

  const ipRows = await countRows(ipBucket);
  assert(
    ipRows === 5,
    "but leaves the IP budget alone — it bounds a spray across accounts",
    `IP bucket rows = ${ipRows}`,
  );
}

async function checkAuthenticatedRoleIsLockedOut() {
  console.log("\nAccess — the `authenticated` role cannot read the table");

  let message = "no error";
  try {
    await withRLS(randomUUID(), (tx) => tx.$queryRaw`select count(*) from rate_limit_events`);
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }

  assert(
    /permission denied/i.test(message),
    "a signed-in user's role is denied outright",
    message.replace(/\s+/g, " ").slice(0, 120),
  );

  // Control: the same role can read a table it is supposed to reach, so the
  // denial above is this table's grants and not a broken withRLS().
  let controlWorked = false;
  try {
    await withRLS(randomUUID(), (tx) => tx.$queryRaw`select count(*) from clients`);
    controlWorked = true;
  } catch {
    controlWorked = false;
  }

  assert(controlWorked, "the same role can still read clients (control)", `ok = ${controlWorked}`);
}

async function main() {
  ({ prisma } = await import("../src/lib/prisma"));
  ({ withRLS } = await import("../src/lib/db"));
  rateLimit = await import("../src/lib/rate-limit");

  console.log(`Rate limiter checks (run ${runId})`);

  await checkConsume();
  await checkCheckingDoesNotSpend();
  await checkWindowExpiry();
  await checkLoginSequence();
  await checkAuthenticatedRoleIsLockedOut();

  await rateLimit.clearRateLimitHits([
    consumeBucket,
    windowBucket,
    rateLimit.bucketFor.loginEmail(loginEmail),
    rateLimit.bucketFor.loginIp(testIp),
  ]);

  const leftover = await prisma.$queryRaw<{ count: number }[]>`
    select count(*)::int as count from rate_limit_events where bucket like ${`%${runId}%`}`;
  assert(
    (leftover[0]?.count ?? -1) === 0,
    "this run's rows are cleaned up",
    `remaining = ${leftover[0]?.count}`,
  );

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  await prisma.$disconnect();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (error) => {
  console.error(error);
  await prisma?.$disconnect();
  process.exit(1);
});
