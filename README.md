# Client Workflow & Progress Tracking System

Internal tool for tracking client assignment workflow — who is doing what for
which client, which stage it is at, which documents are still outstanding, and
what is overdue. Replaces the firm's Excel tracking sheet.

Requirements, data model and build stages: [`client-workflow-system-brief.md`](client-workflow-system-brief.md).
Progress log and working rules: [`CLAUDE.md`](CLAUDE.md).

## Stack

Next.js (App Router, TypeScript) · Tailwind CSS · Supabase (Postgres, Auth,
Storage) · Prisma · Zod · deployed on Vercel.

Access control is enforced by Postgres Row-Level Security, not by app code.
Every query runs as the `authenticated` role with the caller's id set as
`request.jwt.claims`, so the policies are the real boundary — see
[`src/lib/db.ts`](src/lib/db.ts).

## Running locally

```bash
npm install
npx prisma migrate deploy
npm run dev
```

Environment variables (`.env` for Prisma, `.env.local` for the app). Every row
below was checked against the actual `process.env` references in `src/`,
`prisma/` and `scripts/`:

| Variable | Read by | Notes |
|---|---|---|
| `DATABASE_URL` | `src/lib/prisma.ts`, `scripts/check-rls-locality.ts` | The connection the app queries through |
| `DIRECT_URL` | `prisma.config.ts` | Migrations only. Never used at runtime |
| `NEXT_PUBLIC_SUPABASE_URL` | app (`src/lib/supabase/*`), seeds, scripts | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | app (`src/lib/supabase/*`), seeds, scripts | Publishable anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | `src/lib/supabase/admin.ts` (employee management), `prisma/seed-*.ts`, `scripts/*` | **Required since the employee management module.** Creating a login, sending an invitation, banning an account — Supabase exposes these only to service_role, so there is no RLS-friendly alternative. Server-only: the module is guarded with `import "server-only"` so a client component importing it fails the build, and the name has no `NEXT_PUBLIC_` prefix so Next will not inline it into a browser bundle |
| `AUTH_FORWARD_SECRET` | `src/lib/auth-forward.ts` (proxy + pages) | Any 32-byte random value. Signs the user id the proxy forwards to the page so it cannot be forged. Unset = correct but slower (a full Auth check on every render) |
| `NEXT_PUBLIC_SITE_URL` | `src/lib/site-url.ts` | The app's own public origin, used to build the link inside a password reset email. Optional locally (falls back to the request's Host header). **Set it in production** — see the note under the deploy table |
| `PRISMA_QUERY_LOG` | `src/lib/prisma.ts` | Optional, development only — a file path to append every SQL statement to, for `scripts/check-round-trips.ts`. Ignored when `NODE_ENV=production`, because a serverless filesystem is read-only |

There is no self-signup. Accounts are created in Supabase Auth with `name`,
`role` and `division_id` in the user metadata; a trigger on `auth.users` copies
them into `public.users`.

## Deploy checklist (Vercel)

Everything below was verified against this repository and the live Supabase
project on 2026-07-27. Work top to bottom; steps 1-3 happen before the first
deploy.

### 1. Environment variables on the Vercel project

Set these for **Production** and **Preview**. Four of the six local variables
are needed; two are deliberately left out.

| Variable | Production value |
|---|---|
| `DATABASE_URL` | **Changes.** The transaction pooler — same string as local but port `6543` (below) |
| `NEXT_PUBLIC_SUPABASE_URL` | Same as local — one Supabase project serves both |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Same as local |
| `AUTH_FORWARD_SECRET` | **Must be set.** Generate a fresh one: `openssl rand -base64 32`. Without it the app still behaves correctly, it just pays ~200ms of Supabase Auth on every render |
| `NEXT_PUBLIC_SITE_URL` | **Must be set** to the deployment's own origin, e.g. `https://workflow.example.com` — no trailing slash |
| `DIRECT_URL` | **Not needed.** Migrations are run from a laptop, not from the build |
| `SUPABASE_SERVICE_ROLE_KEY` | **Must be set** (this reversed with the employee management module — it used to say "do not add"). Without it `/employees` renders read-only and every account action fails with a clear banner rather than a mystery. It is still a full bypass of every RLS policy, so treat it as the most sensitive value in the project: set it only as an encrypted Vercel environment variable, never in `NEXT_PUBLIC_*`, and rotate it in the Supabase dashboard if it is ever pasted anywhere it should not be |

`NEXT_PUBLIC_SITE_URL` is not a convenience. Without it, `siteOrigin()` falls
back to the request's `Host` header — which the client controls — so a request
carrying `Host: evil.example` would produce a password reset link pointing at
`evil.example`, and the victim clicking it would hand over a live recovery
token. Supabase's redirect allow-list (step 4) blocks that independently, so the
two together fail closed; this variable is what stops us asking for the wrong
thing in the first place.

The production `DATABASE_URL` — paste the database password in place of
`<PASSWORD>`, everything else is already correct:

```
postgresql://postgres.qvycziyswnqpjkmugyad:<PASSWORD>@aws-1-ap-south-1.pooler.supabase.com:6543/postgres
```

That is the local string with `5432` changed to `6543`. Local dev stays on
`5432` (the session pooler): serverless functions open many short-lived
connections, which is what the transaction pooler exists for, while a long-lived
dev server does not need it.

Verified on 6543 before writing this down: the dashboard, division-overview and
trash queries all run, RLS still refuses another employee's client, and the
`request.jwt.claims` set inside `withRLS()` do **not** survive the transaction —
checked five times in a row, since transaction-mode pooling hands out a
different backend per transaction and a leak would land on someone else's
request.

### 2. Run the migrations — before the first deploy

```bash
npx prisma migrate deploy
```

`migrate deploy` is the correct command, not `migrate dev`: it applies the
existing migration files and nothing else. `migrate dev` is a development
command that writes new migration files and can offer to reset the database —
never point it at production.

Run it **before** the first deploy, from a laptop, with the local `.env`. The
app expects its tables to exist the moment it boots, and the build does not run
migrations. It goes over `DIRECT_URL` (see `prisma.config.ts`), which keeps
migrations off the transaction pooler — PgBouncer hands out a different backend
per transaction, which would break the session-level advisory lock Prisma takes
to stop two deploys migrating at once.

Re-run the same command after any future deploy that adds a migration, before
the new code is serving traffic.

### 3. Region

`vercel.json` pins functions to `bom1` (Mumbai), next to the Supabase project in
`ap-south-1`. Every page render makes two network hops, one to Supabase Auth and
one to Postgres; co-locating them is worth more than any application-level
optimisation. Delete the file if you would rather set the region in the Vercel
dashboard.

### 4. After the first deploy

1. Add the deployment URL to **Supabase → Authentication → URL Configuration**:
   as the **Site URL**, and add **`https://<your-domain>/auth/callback`** to the
   **redirect allow-list** (add `/auth/confirm` too if any old invitation emails
   are still outstanding). Sign-in itself is `signInWithPassword` and uses no
   redirect URL, so this does not block logging in — but every invitation and
   every password reset is refused by Supabase unless the callback is on the
   allow-list. Inviting is how every account is created, and resetting is the
   only way back in for a user who forgets their password, so neither is
   optional.

   **Why `/auth/callback` and not `/auth/confirm`:** Supabase's default email
   templates verify the token at Supabase and hand the session back in the URL
   *fragment* (`#access_token=…`). A fragment never reaches the server, so a
   route handler cannot see it — `/auth/callback` is a client page that reads it
   in the browser and calls `setSession`. This is not theoretical: it is the bug
   that made the first real invitation, and every password reset ever sent, land
   on "that link has expired". `scripts/check-auth-flow.ts` now mints real links
   and follows them, so it fails if this is ever pointed back at a server route.
2. Sign in on the deployed URL and open each page: `/dashboard`, `/clients`, a
   client, an assignment, `/management`, `/trash`. Upload and download one
   document — that exercises Supabase Storage's own RLS policies, which are
   separate from the table policies.
3. **Walk the password reset end to end on the deployed URL**, because it is the
   one flow that cannot be verified locally — it depends on an email actually
   arriving. Request a link from `/forgot-password`, follow it, set a new
   password, and confirm you land on `/login` with the "password has been
   changed" notice and can sign in with it. The old session is deliberately
   revoked everywhere at that point, so expect to be signed out on other
   devices.
4. Check Vercel's runtime logs are clean. Errors arrive as single-line JSON via
   [`src/lib/logger.ts`](src/lib/logger.ts) and Next's `onRequestError` hook;
   the reference shown on an error page is Next's error digest and appears in
   that same line.

### 5. Email delivery — do this before inviting anyone real

Supabase's built-in SMTP is explicitly not for production: a few messages an
hour, from a Supabase address, with no control over the sending domain. Both
flows that matter depend on it — invites (the only way an account is created)
and password resets (the only way back into one) — so on the default sender they
will silently rate-limit or land in spam.

Connect a real provider under **Authentication → Emails → SMTP Settings**
(Resend, Postmark or SES), sending from the firm's own domain, and publish the
three DNS records that make it deliverable: **SPF**, **DKIM** and **DMARC**.
Then send yourself one invite and one reset and confirm both arrive in an inbox
rather than a spam folder.

## Rolling back

Vercel keeps every previous deployment and promoting an older one is instant, so
the code half of a rollback is a dashboard click (Deployments → the last good
one → Promote to Production). The database half does not come with it, and that
asymmetry is the whole risk:

- **`prisma migrate deploy` has no down-migration.** There is no `migrate
  rollback`. Reverting a schema change means writing a new forward migration
  that undoes it, and if the old one destroyed data, that data is gone.
- **Migrations are applied from a laptop, before the deploy.** So for a period
  measured in minutes, the new schema is live under the old code — and after a
  rollback, indefinitely.

The rule that follows, and the only one that keeps a rollback safe:

> **Every migration must leave the previous deployment working.** Add columns
> nullable or with a default; never rename or drop a column that shipped code
> still reads; never narrow a type or add a constraint the old code can violate.
> A rename is two deploys — add the new column and write to both, then drop the
> old one in a later migration once nothing reads it.

To roll back:

1. Promote the last good deployment in Vercel. If the migration followed the
   rule above, this is sufficient and you are done.
2. If it did not, the schema now has to move too. Write a forward migration that
   restores what the old code needs and apply it with `npx prisma migrate
   deploy` before promoting.
3. Check the runtime logs afterwards. A rollback that leaves the old code
   reading a column that no longer exists shows up as a Postgres error in every
   request, not as a blank page.

Everything else in this app rolls back with the code, because nothing is cached
server-side and no state lives outside Postgres and Supabase Storage.

### Before the firm's real data goes in

The three RLS test accounts (`rls-a@test.local`, `rls-b@test.local`,
`rls-c@test.local`), both `RLS Test Division` rows and the client
"RLS Test Client (A)" are still in the database on purpose — the verification
scripts use them. Delete them first:

```bash
npx tsx scripts/cleanup-rls-test-data.ts --confirm
```

It lists what it found and stops without the `--confirm` flag, so run it once
bare to see the damage before authorising it. This is the one script in the repo
that destroys data, and it is deliberately not wired into anything. Re-running
`prisma/seed-rls-test-users.ts` recreates the fixtures if the checks are needed
again later.

### Notes for whoever deploys next

- **A clean checkout cannot build without `prisma generate`.** The client is
  generated into `/generated`, which is gitignored, so `npm run postinstall`
  (wired to `prisma generate`) is what makes a fresh clone — including Vercel's
  build — compile at all. Confirmed by deleting `/generated` and watching
  `next build` fail on `Cannot resolve ../../generated/prisma/client`.
- **Nothing in `src/` hardcodes a host, port or URL.** Every redirect is a
  relative path, so the app does not care what domain it is served from. The one
  place that needs to know its own origin is the password reset email, which
  reads it from `NEXT_PUBLIC_SITE_URL` (see
  [`src/lib/site-url.ts`](src/lib/site-url.ts)) rather than from a constant.
  Other than that, the only absolute URLs in the repo are `BASE_URL` defaults in
  `scripts/`, which are developer tooling and never run in production.
- **Rate limiting needs no infrastructure.** Counters live in the
  `rate_limit_events` table, so there is nothing to provision and nothing to
  configure per environment — see [`src/lib/rate-limit.ts`](src/lib/rate-limit.ts)
  for why it is not in memory. The table is owner-only (no grants, RLS on with no
  policies) and purges its own expired rows, so it needs no scheduled job.
- `next build` is clean: no errors, no warnings. (`npx eslint` still crashes on
  `eslint-config-next` with ESLint 9 flat config — a known issue, logged in
  CLAUDE.md, and it does not affect the build.)

Errors are logged as single-line JSON via
[`src/lib/logger.ts`](src/lib/logger.ts) and Next's `onRequestError` hook, so
they are searchable in Vercel's runtime logs. The reference shown on an error
page is Next's error digest and appears in that same log line.
