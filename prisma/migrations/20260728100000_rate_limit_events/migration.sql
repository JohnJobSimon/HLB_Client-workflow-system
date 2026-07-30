-- One row per rate-limited attempt. Counting rows in a time window is the whole
-- mechanism; see src/lib/rate-limit.ts for the queries.
--
-- Why the database and not memory. An in-process Map is wrong here twice over:
-- Vercel runs an unknown number of instances, so a per-instance counter divides
-- the real limit by that number; and this codebase has already been bitten by
-- the subtler version — a server action and the render after it are bundled
-- into different module layers, so a module-level Map is instantiated twice
-- within a single process (see the profile cache in src/lib/current-user.ts).
-- A limiter that under-counts is not a limiter. Postgres is already here, the
-- login path already pays a network round trip to Supabase Auth, and one more
-- statement on that path is not the cost worth optimising.
--
-- Why not Redis: it would be a second datastore and a paid dependency for a
-- 15-20 user internal tool, against this project's standing "no caching layer"
-- rule.

create table public.rate_limit_events (
  id          bigserial   primary key,
  -- Namespaced identity of the thing being limited, e.g. "login:email:a@b.com".
  -- Opaque to SQL: the shape is decided in one place in rate-limit.ts.
  bucket      text        not null,
  occurred_at timestamptz not null default now()
);

-- Every query is "rows for this bucket, recent first" — as a count, or as a
-- delete of the ones that have aged out.
create index rate_limit_events_bucket_occurred_at
  on public.rate_limit_events (bucket, occurred_at desc);

-- This table is written on the *unauthenticated* login path, so it is reached
-- through the Prisma connection (the table owner) rather than withRLS(), which
-- needs a user id it does not have yet. That makes locking it down important:
-- no client-facing role has any business reading a list of who has been trying
-- to sign in.
--
-- Two independent locks, because either one alone is a single point of failure.
-- The grant is revoked explicitly because 20260724102000 set default privileges
-- that would otherwise hand SELECT/INSERT/UPDATE/DELETE to `authenticated` on
-- every future table in this schema, including this one.
revoke all on public.rate_limit_events from authenticated, anon;
revoke all on sequence public.rate_limit_events_id_seq from authenticated, anon;

-- RLS on with no policies at all denies every row to every non-owner role. The
-- owner connection Prisma uses is unaffected (it is not FORCE'd), which is
-- exactly the asymmetry wanted.
alter table public.rate_limit_events enable row level security;
