// Rate limiting, counted in Postgres.
//
// Why this exists at all: sign-in had no attempt limit, so a password could be
// guessed as fast as the network allows. Supabase does rate-limit its own auth
// endpoints, but per IP — and sign-in here runs in a *server action*, so every
// attempt reaches Supabase from a Vercel function's IP, not the visitor's. That
// limiter therefore cannot tell an attacker's thousand guesses from ordinary
// traffic, and if it ever did trip it would lock out the whole firm at once.
// The protection has to be ours, and it has to key on the email.
//
// Why Postgres rather than memory: see the migration (20260728100000). Short
// version — serverless instance count is unknown, and a module-level Map in
// this codebase is instantiated twice inside a single process anyway.
//
// Every access here is hand-written SQL through the plain Prisma client, not
// withRLS(): the login path has no user id to build an RLS context from, and
// the table is deliberately unreachable by the `authenticated` role. One
// statement per operation, because a statement is a ~60ms round trip.
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "./prisma";

export type RateLimitRule = { limit: number; windowSeconds: number };

const MINUTE = 60;
const HOUR = 60 * 60;

// Budgets. The auth ones are tight because the firm is 15-20 people who each
// sign in once or twice a day: a human who has typed a password wrong five
// times in a quarter of an hour has forgotten it and needs the reset link, not
// a sixth attempt. The IP budget sits well above that because a whole office
// can share one address.
export const RATE_LIMITS = {
  loginEmail: { limit: 5, windowSeconds: 15 * MINUTE },
  loginIp: { limit: 20, windowSeconds: 15 * MINUTE },
  passwordResetEmail: { limit: 3, windowSeconds: 15 * MINUTE },
  passwordResetIp: { limit: 15, windowSeconds: 15 * MINUTE },
  // Resource limits rather than credential ones: an upload costs storage that
  // is billed, and a signed URL is a Storage API call.
  upload: { limit: 30, windowSeconds: HOUR },
  download: { limit: 120, windowSeconds: HOUR },
  // Every one of these sends a real email on the firm's sending domain, so the
  // budget protects deliverability as much as cost — a burst of invitations
  // that bounces is how a domain's reputation is spent. Keyed per manager
  // rather than per recipient: onboarding a new intake means several invites in
  // a row, which is legitimate, while one account emitting hundreds is not.
  employeeInvite: { limit: 20, windowSeconds: HOUR },
} satisfies Record<string, RateLimitRule>;

// Bucket names are built in this one place so the namespace stays coherent and
// a typo cannot silently create a second, empty bucket that never limits
// anything. Emails are lower-cased because Supabase treats them
// case-insensitively and two spellings must not mean two budgets.
export const bucketFor = {
  loginEmail: (email: string) => `login:email:${email.trim().toLowerCase()}`,
  loginIp: (ip: string) => `login:ip:${ip}`,
  passwordResetEmail: (email: string) => `reset:email:${email.trim().toLowerCase()}`,
  passwordResetIp: (ip: string) => `reset:ip:${ip}`,
  upload: (userId: string) => `upload:user:${userId}`,
  download: (userId: string) => `download:user:${userId}`,
  employeeInvite: (userId: string) => `employee-invite:user:${userId}`,
};

export type RateLimitCheck = { bucket: string; rule: RateLimitRule };

export type RateLimitResult = {
  allowed: boolean;
  // Which budget ran out, for the log. Never shown to the user — telling a
  // visitor whether they hit the per-email or per-IP limit is a hint about
  // whether the account exists.
  exceeded?: string;
  retryAfterSeconds: number;
};

// A window's worth of rows is the entire state. Rows that have aged out of the
// window are deleted in the same statement that counts, so the table stays
// proportional to current activity and needs no scheduled cleanup. The DELETE
// and the SELECT see the same snapshot, and their WHERE clauses are disjoint
// (older than the window vs. inside it), so the purge cannot affect the count.
async function hitsPerBucket(checks: RateLimitCheck[]): Promise<Map<string, number>> {
  const values = Prisma.join(
    checks.map(
      ({ bucket, rule }, index) =>
        // Postgres cannot infer a parameter's type inside a bare VALUES list;
        // the first row carries the casts and the rest follow from it.
        index === 0
          ? Prisma.sql`(${bucket}::text, ${rule.windowSeconds}::int)`
          : Prisma.sql`(${bucket}, ${rule.windowSeconds})`,
    ),
  );

  const rows = await prisma.$queryRaw<{ bucket: string; hits: number }[]>`
    with budget (bucket, window_seconds) as (values ${values}),
    purged as (
      delete from rate_limit_events event
        using budget
        where event.bucket = budget.bucket
          and event.occurred_at < now() - make_interval(secs => budget.window_seconds)
    )
    select budget.bucket, count(event.id)::int as hits
      from budget
      left join rate_limit_events event
        on event.bucket = budget.bucket
       and event.occurred_at > now() - make_interval(secs => budget.window_seconds)
     group by budget.bucket`;

  return new Map(rows.map((row) => [row.bucket, row.hits]));
}

// Reads the budgets without spending any. Used on the login path, where only a
// *failed* attempt should count — otherwise signing in correctly every morning
// would eventually lock you out.
export async function checkRateLimits(checks: RateLimitCheck[]): Promise<RateLimitResult> {
  const hits = await hitsPerBucket(checks);
  const exceeded = checks.find(({ bucket, rule }) => (hits.get(bucket) ?? 0) >= rule.limit);

  return exceeded
    ? { allowed: false, exceeded: exceeded.bucket, retryAfterSeconds: exceeded.rule.windowSeconds }
    : { allowed: true, retryAfterSeconds: 0 };
}

export async function recordRateLimitHits(buckets: string[]): Promise<void> {
  if (buckets.length === 0) {
    return;
  }

  const rows = Prisma.join(buckets.map((bucket) => Prisma.sql`(${bucket})`));
  await prisma.$executeRaw`insert into rate_limit_events (bucket) values ${rows}`;
}

// Called after a successful sign-in: the person proved they are who they said,
// so the failures that came before were theirs and are forgiven. Without this a
// user who fumbles their password four times and then gets it right would spend
// the next quarter of an hour one mistake away from a lockout.
export async function clearRateLimitHits(buckets: string[]): Promise<void> {
  if (buckets.length === 0) {
    return;
  }

  const list = Prisma.join(buckets.map((bucket) => Prisma.sql`${bucket}`));
  await prisma.$executeRaw`delete from rate_limit_events where bucket in (${list})`;
}

// Check and record together, in one statement and one round trip. This is the
// right shape when every call counts against the budget (uploads, downloads) —
// unlike login, where success must not.
//
// Two simultaneous requests can both observe hits < limit and both insert, so
// the limit is approximate under concurrency. That is a deliberate trade: the
// alternative is serializable isolation or a lock on every call, and letting a
// 30/hour budget occasionally admit 31 costs nothing that matters here.
export async function consumeRateLimit(
  bucket: string,
  rule: RateLimitRule,
): Promise<RateLimitResult> {
  const rows = await prisma.$queryRaw<{ allowed: boolean }[]>`
    with purged as (
      delete from rate_limit_events
        where bucket = ${bucket}
          and occurred_at < now() - make_interval(secs => ${rule.windowSeconds}::int)
    ),
    recent as (
      select count(*)::int as hits
        from rate_limit_events
       where bucket = ${bucket}
         and occurred_at > now() - make_interval(secs => ${rule.windowSeconds}::int)
    ),
    recorded as (
      insert into rate_limit_events (bucket)
      select ${bucket} from recent where hits < ${rule.limit}::int
      returning 1
    )
    select exists (select 1 from recorded) as allowed`;

  const allowed = rows[0]?.allowed ?? false;

  return allowed
    ? { allowed: true, retryAfterSeconds: 0 }
    : { allowed: false, exceeded: bucket, retryAfterSeconds: rule.windowSeconds };
}

// Vercel's edge overwrites x-forwarded-for with the real client address, so the
// left-most entry is trustworthy *in that deployment*. It is not trustworthy in
// general — anywhere without a proxy in front, a client can send whatever it
// likes — which is why the per-IP budget is only ever a second line of defence
// behind the per-email one, never the only thing standing between an attacker
// and an account.
export function clientIpFrom(requestHeaders: Headers): string {
  const forwarded = requestHeaders.get("x-forwarded-for");

  if (forwarded) {
    return forwarded.split(",")[0]!.trim();
  }

  // Local dev has neither header. Everyone shares one bucket there, which is
  // harmless — and the per-email budget still applies normally.
  return requestHeaders.get("x-real-ip")?.trim() || "unknown";
}

export function retryAfterMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
