# CLAUDE.md — Client Workflow & Progress Tracking System

## Project
Internal tool for an accounting/consulting firm to track client assignment
workflow, replacing an Excel sheet. See `client-workflow-system-brief.md`
for full requirements, tech stack, and data model — read it before starting
any work.

## Rules for this project
- Use clean code: descriptive names, small functions, no dead code.
- Every file starts with a comment block explaining what it contains and why.
- Non-obvious logic gets inline comments.
- Server-side validation (Zod) on every form/API input — never trust client input.
- Access control is enforced via Postgres RLS policies, not just app-code checks.
- No caching layer, no load balancer, no premature abstraction — this is a
  15-20 user internal tool. Keep it simple and correct over clever.

## Workflow
- Work stage-by-stage as defined in the brief (Stage 1: Foundation,
  Stage 2: Core Workflow, Stage 3: Management View & Hardening).
- After finishing a stage or a meaningful chunk of it:
  1. Update the "Progress Log" section below with what was completed.
  2. Tell me exactly how to test it manually (commands + steps).
  3. Tell me the git commands to commit and push it.
- Don't move to the next stage until I confirm the current one works.

## Tech stack
Next.js (App Router, TypeScript), Tailwind CSS, Supabase (Postgres, Auth,
Storage), Prisma, Zod, deployed on Vercel. Full details in the brief.

## Progress Log
- [x] Stage 1: Foundation (2026-07-24)
  - Prisma schema for full data model (divisions, users, clients, services,
    stage_templates, assignments, stages, documents)
  - Next.js 16 App Router + TypeScript + Tailwind v4 scaffolded manually
    (create-next-app refused because the folder name has capital letters)
  - Supabase Auth wired up: browser/server clients, login page, session
    middleware, and an `auth.users` → `public.users` sync trigger that reads
    role/division from invite metadata (no public self-signup)
  - RLS enabled on every table; employees see only their own assignments,
    managers/supervisors see their whole division. Required a fix migration
    for a policy recursion bug (clients ↔ assignments) and a grants migration
    (Supabase's default privileges don't include SELECT/INSERT/UPDATE/DELETE
    for tables created outside the dashboard)
  - Accounting service seeded with its 3-stage template (Data Entry, Review, MIS)
  - Basic client CRUD: list + search, create, view/edit, onboarding approval
  - **Resolved 2026-07-26:** the Supabase DB password had been committed in
    plaintext in an earlier commit (`prisma/schema.prisma`) and pushed to
    GitHub. Rotated in the Supabase dashboard and updated in all four local
    connection strings (`DATABASE_URL` + `DIRECT_URL` in both `.env` and
    `.env.local`); both verified connecting. The leaked credential is now
    dead. **No git history scrub** — the repository is private and the
    credential is worthless, so a force-push rewriting three merged PRs was
    not worth the disruption. `schema.prisma` no longer hardcodes a URL
    (Prisma reads it from the environment via `prisma.config.ts`), and both
    env files are gitignored and untracked, so the leak path is closed at
    source.
- [x] Stage 2: Core Workflow (2026-07-25)
  - Assignment creation (manager/supervisor only, RLS-enforced) auto-generates
    Stage rows from the service's StageTemplate in one transaction. Needed a
    new stages INSERT policy — Stage 1 only had select/update on stages.
  - Stage status updates (pending/in_progress/completed) from the assignment
    detail page; completedAt set/cleared alongside status.
  - Document tracking: add a required document by name, change its status
    (missing/requested/received/under_review), upload a file. Added a
    Supabase Storage "documents" bucket with its own RLS policies (mirroring
    the assignments access rule: own assignment or manager/supervisor of the
    client's division) — uploads go through the user's real Supabase session
    so Storage's RLS is what enforces access, not app code. Downloads go
    through a route handler that signs a short-lived URL after an RLS-gated
    Prisma lookup confirms the caller can see that document.
  - Progress % derived from stage counts at read time (`progressPercent()`),
    shown on client/assignment/dashboard views — never stored.
  - Employee dashboard at `/dashboard` (now the post-login landing page):
    the signed-in user's own open assignments, sorted by priority then due
    date, with next-pending-stage shown inline.
  - Verified end-to-end in-browser as the test manager: created an
    assignment, advanced a stage, watched progress % update, added a
    document, and confirmed the Storage upload/signed-URL/anon-denied path
    with a script hitting the same code path as the app.
  - **(Was outstanding from Stage 1: DB password rotation — done 2026-07-26,
    see Stage 1 entry.)**
- [x] Stage 2 follow-up: UI pass + performance (2026-07-25)
  Prompted by feedback that pages looked rough and every navigation was slow.
  - **Fixed a node-postgres deprecation warning** that showed as a console
    error. Cause was ours: Prisma resolves each relation with a separate
    SELECT, and several of those ran concurrently on the single connection a
    transaction holds. Measured: the assignment and client detail pages issued
    8 statements ≈ 1.3s each.
  - **Round-trip discipline.** The database is remote (~60ms per round trip),
    so statement count is the thing that matters. Changes:
    - `set_config` for claims + role is now one statement, not two.
    - `withAuth()` in `src/lib/current-user.ts` is the entry point for
      authorised queries. Profile and auth lookups are wrapped in React
      `cache()` so the layout and page share them.
      **CORRECTION (2026-07-27):** this entry originally also claimed
      `withAuth()` "shares one transaction instead of opening a second just to
      load the profile". It did not. `getCurrentUser()` opened its own
      transaction for the profile and `withAuth()` then opened a second one for
      the page's query — 8 round trips per page instead of 4, from the day this
      entry was written until 2026-07-27, when it was measured and fixed. See
      the round-trip entry at the end of this log.
    - The proxy already validates the session, so it forwards the user id on a
      header (`x-authenticated-user-id`, stripped of any client-supplied value
      first) instead of the page repeating the ~300ms Supabase Auth call.
      `getAuthUserId()` falls back to `getUser()` off-matcher.
    - The three hot read paths are hand-written single-statement SQL in
      `src/lib/queries.ts` (documented there). Writes stay on Prisma.
    - **Verified RLS still filters the raw-SQL path**: an employee in another
      division, and one in the same division without an assignment, both see
      nothing. Raw SQL runs as `authenticated` inside the same transaction, so
      policies apply identically.
    - Net: ~2.7s → ~950ms warm per navigation locally. Most of the remainder
      is the two unavoidable network hops (Supabase Auth + the DB). **In
      production, deploy the Vercel app in a region close to the Supabase
      project (ap-south-1)** — that is worth more than any of the above.
  - **UI pass.** Shared `(app)` route-group layout with header, nav, current
    user and a Sign out action (there was previously no way to log out).
    Added small presentational primitives in `src/components/ui.tsx` (Card,
    Badge, ProgressBar, Field, Button). Status controls are colour-coded
    selects that submit on change, replacing a redundant badge-plus-dropdown
    pair; document upload is one compact button instead of the default
    "Choose File / no file selected / Upload" trio. Committed to a single
    light theme — the old CSS had dark-mode variables that the components
    never honoured.
  - Fixed a real bug found while verifying: after a status update the select
    kept showing its previous value, because React does not re-apply
    `defaultValue` to an existing element. Keyed on the saved status.
  - Renamed `middleware.ts` → `proxy.ts` (Next.js 16 convention; clears the
    deprecation warning on every build).
  - **Known issue:** `npx eslint` crashes with a circular-structure error from
    `eslint-config-next` + ESLint 9 flat config. `next build` type-checks
    fine; the lint setup needs untangling.
- [x] Stage 3: Management View & Hardening (2026-07-26) — code complete,
      Vercel deploy still to be done by hand (see below)
  - **Management view** at `/management` (nav link shown to managers/
    supervisors only; the page itself 404s for employees). Five headline
    counts, the overdue list, outstanding documents, and workload per employee.
    It is one SQL statement in `findDivisionOverview()` — five separate
    queries would have been five ~60ms round trips on a page that gets
    checked several times a day. No division filter appears in that SQL on
    purpose: RLS already scopes every table involved, and repeating the rule
    in a second place is how the two drift apart. Workload LEFT JOINs from
    `users` so an employee with nothing on their plate still shows up.
  - **Priority and urgency surfaced consistently.** Added `dueDateInfo()`
    (`src/lib/due-date.ts`) — overdue / due within 7 days / scheduled, compared
    at day granularity so a deadline is not "overdue" at 18:00 on the day it
    is due. `DueDate` and `PriorityBadge` render it identically on the
    dashboard, client detail, assignment detail and management views.
  - **Zod on every input, not just the obvious ones.** Stage status updates
    were previously a bare TypeScript cast; document status/upload, and the
    ids bound into server actions, were unchecked. Uploads now have a 25 MB
    limit with a readable message, due dates must be real `YYYY-MM-DD`, and
    the document download route validates its uuid before touching Prisma.
  - **Error handling and logging.** `runAction()` (`src/lib/actions.ts`) wraps
    every action: framework control-flow throws (`redirect`/`notFound`) are
    rethrown via `unstable_rethrow`, anything else is logged in full and shown
    to the user as one generic sentence — Postgres errors name tables, columns
    and policies, and that detail belongs in the log. Added `error.tsx`,
    `not-found.tsx`, `global-error.tsx`, and `instrumentation.ts`'s
    `onRequestError` so every uncaught server error lands in Vercel's log as
    single-line JSON with the route attached. Failed sign-ins are logged too.
  - **Verified** against the real database: created a throwaway overdue,
    urgent assignment with an outstanding document, confirmed every count,
    list and workload row came back correct and that `dueDate` arrives as a
    real `Date` (json_agg returns timestamps as strings), then deleted it.
    `next build` type-checks clean. Only one user exists in the dev database,
    so the cross-user RLS scoping of this query could not be re-demonstrated
    here — it relies on the same policies verified for the raw-SQL path in
    the Stage 2 follow-up.
  - **Not done, needs a person:** the Vercel deploy and the smoke test with
    real client records. README now documents the env vars, the region choice
    (`bom1` for a Supabase project in `ap-south-1`) and the
    `prisma migrate deploy` step.
  - **Deployment note:** local `DATABASE_URL` points at the *session* pooler
    (`...pooler.supabase.com:5432`), which is what has always worked here and
    was left alone during the rotation. For Vercel, use the **transaction**
    pooler (port `6543`) instead — serverless functions open many short-lived
    connections, which is exactly what that port is for. Verify one page
    render against it before trusting it, since it changes pooling mode.
- [x] Stage 3 follow-up: navigation fix + UI pass (2026-07-26)
  Prompted by feedback that the header always looked like it was on a page
  called "Client Workflow", and that nav links never highlighted.
  - **The nav bug.** The wordmark was a permanently-bold `<span>` sitting in
    the same row as the links, and no link had an active state — so the only
    bold thing up there was the one thing that was never a page. The wordmark
    is now a brand (logo mark, links to `/dashboard` as a home link does) and
    `src/components/NavLinks.tsx` highlights the current section using
    `usePathname()`, with `/clients/abc` keeping "Clients" lit. It is a client
    island only because knowing the current path requires one; the layout
    stays a Server Component.
  - **The panel in the corner was Next.js's dev-tools overlay**, not part of
    the app — its light/dark setting themes that panel only, which is why the
    site stayed light. Turned off via `devIndicators: false` in
    `next.config.ts` (set it back to `true` for route/bundler diagnostics).
  - **`color-scheme: light`** added to `globals.css`. The app is deliberately
    light-only, but without this declaration a user whose OS is in dark mode
    gets browser-restyled `<select>`s, date pickers and scrollbars — dark grey
    controls on white cards. This was a real latent bug, not cosmetic.
  - **UI pass.** Indigo accent for primary actions, active nav and in-progress
    bars; emerald reserved for completion. New shared primitives so no page
    hand-rolls a card, banner or status colour again: `PageHeader`, `Alert`,
    `LinkButton`, `BackLink`, `Avatar`, `rowClass`. Header is sticky with the
    signed-in user shown as an avatar + role, and the nav drops to its own row
    on narrow screens. Container widened to `max-w-6xl` for the management
    table. Zero counts in the workload table and the stat tiles now recede
    instead of showing red — a zero is never the thing to chase.
  - Verified: `next build` clean, login page rendered in-browser. The
    signed-in pages were not clicked through here (that needs credentials).
- [x] Security & correctness audit — four items (2026-07-26)
  Requested before any new feature work. Each was investigated first and only
  then changed; two were real bugs, one was already correct, one had never
  actually been demonstrated.

  1. **Impersonation via `x-authenticated-user-id` — REAL, fixed.**
     `getAuthUserId()` returned the forwarded header with no validation. The
     fallback to `supabase.auth.getUser()` covered only the *absent* case;
     there was no way to distinguish a proxy-stamped header from one a client
     sent. Not exploitable under the shipped matcher (the proxy deletes inbound
     copies), but the whole guarantee lived in one line of another file.
     Demonstrated: swapping in the widely copy-pasted matcher that excludes
     `api`, a forged header with **no cookie** authenticated as any user
     (404 for a real victim id vs 500 for a random one — proof the header alone
     decided identity).
     Fix: new `src/lib/auth-forward.ts` signs the id with HMAC-SHA256 (Web
     Crypto, so it works in both the Edge proxy and the Node page runtime); the
     proxy stamps id + signature, `getAuthUserId()` accepts the header only on a
     constant-time signature match and otherwise falls through to the real Auth
     check. Fails closed when `AUTH_FORWARD_SECRET` is unset. Re-tested with the
     dangerous matcher: unsigned and mis-signed headers now redirect to /login,
     while a correctly signed one still works, so Stage 2's ~300ms saving is
     intact. **`AUTH_FORWARD_SECRET` must be set in Vercel** (any 32-byte random
     value; without it the app is correct but pays the Auth call every render).
     Caveats recorded: the signature proves "something holding the secret signed
     this id", not "this session is live", and it does not expire — acceptable
     only because these are request headers travelling proxy→page inside the
     server and never appear on a response.
     Also fixed while testing: the document download route's `catch` swallowed
     the `NEXT_REDIRECT` thrown by `redirect("/login")`, so an unauthenticated
     download returned 500 instead of redirecting. Added `unstable_rethrow`,
     matching what `runAction` already did.

  2. **`set_config` locality — already correct, now proven.**
     Both calls in `src/lib/db.ts` pass `true` as the third argument
     (`is_local`), and that is the only `set_config` in the codebase; no stray
     `SET ROLE`/`SET LOCAL` anywhere. No change made.
     `scripts/check-rls-locality.ts` proves it against the real database rather
     than by reading the argument: it runs the **broken** variant
     (`is_local = false`) on a single `pg` Client — one guaranteed physical
     connection — and shows the claims surviving COMMIT and visible to the next
     statement, then shows the real `withRLS()` leaving `role=postgres` and
     empty claims. Two things make it diagnostic: it uses one Client rather than
     the Prisma pool (a pooled version could pass while the bug is present), and
     it asserts the control case *does* leak, so it can never quietly pass by
     proving nothing.

  3. **Timezone handling in `src/lib/due-date.ts` — REAL, fixed.**
     `startOfDay()` used `getFullYear/getMonth/getDate`, which are server-local,
     while due dates are written as `new Date("YYYY-MM-DD")` — parsed as UTC
     midnight per spec — into a `timestamp` column with no zone. The comparison
     therefore mixed two clocks, and which clock depended on where it ran:
     correct on a laptop set to Asia/Dubai, wrong on Vercel (UTC). Worst
     possible shape — invisible in dev, wrong in production.
     Actual symptom, contrary to first guess: everything read one day *less*
     late for the first four hours of each Gulf day. On its due date an
     assignment showed "Due in 1 day"; the morning after it was due it still
     showed "Due today".
     Fix: the due date is read in **UTC** (its stored instant *is* the intended
     calendar day at UTC midnight) and "today" in **Asia/Dubai**, both via
     `Intl.DateTimeFormat` with `en-CA`, then compared as epoch day numbers via
     `Date.UTC` so no local or DST offset can enter. Display also moved off
     `toLocaleDateString()` (server locale *and* zone — the same bug, quieter)
     to `Intl` pinned to UTC in en-GB, e.g. "26 Jul 2026"; `-1 day` now reads
     "Due tomorrow".
     `scripts/check-due-dates.ts` sweeps all 24 hours of a Dubai day asserting a
     due-today date is never overdue, and that it flips at exactly Dubai
     midnight. Run it under both `TZ=UTC` and `TZ=Asia/Dubai` — it passes under
     both, and under UTC reports the legacy algorithm disagreeing on exactly
     4 of 24 hours, which is the bug quantified.

  4. **Multi-user RLS — demonstrated for the first time.**
     Until now RLS had only ever been exercised against a single user, so
     "employees see only their own work" had never been observed failing for the
     right reason. `prisma/seed-rls-test-users.ts` (idempotent, rotates
     passwords) creates Employee A (div 1, owns a client + assignment + an
     uploaded document), Employee B (div 1, no assignment to A's client) and
     Employee C (div 2). B is the case worth having: same division, still sees
     nothing — `employee_has_assignment_for_client()` doing its job, since "can
     see the division" and "can see this client" are easy to conflate.
     `scripts/check-rls-multi-user.ts` checks two layers, which can fail
     independently: the policies via `withRLS()`, and the running app via real
     `signInWithPassword` sessions. All pass — B and C get null at the database
     and 404 on `/clients/<A's>`, `/assignments/<A's>` and the download route,
     and all three employees get 404 on `/management`.
     Two deliberate controls, without which the result would be worthless:
     `/dashboard` returns 200 for all three (proves the session works and the
     404s are the policy, not a broken page), and A gets **307 to a signed URL**
     on the download route (the seed uploads a real file through A's own
     session, so `file_url` is populated — otherwise the route would 404 for
     everyone and the test would pass for entirely the wrong reason).

  - **Bug found by item 4: "Replace file" was broken for every user — fixed.**
     The original documents_storage migration created select/insert/delete
     policies but **no update**, while `uploadDocumentFile()` calls
     `upload(..., { upsert: true })` — and an upsert over an existing object is
     an UPDATE on `storage.objects`. First upload worked, every replacement
     failed with the raw "new row violates row-level security policy" in the red
     banner. Unnoticed because nobody had uploaded twice to the same document.
     Migration `20260726120000_documents_storage_update_policy` adds the UPDATE
     policy with the same predicate as the other three, and both USING and WITH
     CHECK (USING alone would let a caller move an object they can see into a
     folder they cannot).
     `scripts/check-document-replace.ts` verifies end to end as A: first upload
     succeeds, second upload to the same path now succeeds, content reads back
     as the new version, exactly one object remains, and Employee B still cannot
     overwrite a file under A's assignment (the new policy widened nothing).
  - **Known, reported not fixed:** the Storage object path embeds the original
     filename (`<assignment_id>/<document_id>-<file name>`), so replacing a file
     with one of a *different* name writes a new object and leaves the previous
     one behind. `file_url` points at the new file, so the app is correct; the
     old object is orphaned and storage grows. Not a security issue — both
     objects sit under the same assignment folder and carry identical access
     rules. Fix would be to delete the old `file_url` object after a successful
     upload, or drop the filename from the path.
  - **Pre-production checklist (do before the firm's real data goes in):**
     1. Delete the three RLS test auth users (`rls-a@test.local`,
        `rls-b@test.local`, `rls-c@test.local`), both `RLS Test Division 1/2`
        rows, and the client "RLS Test Client (A)" — the cascade takes its
        assignment, stages and document with it. Kept deliberately until then.
     2. Set `AUTH_FORWARD_SECRET` in Vercel (see item 1).
     3. Re-run `scripts/check-rls-locality.ts` and `scripts/check-due-dates.ts`
        once the Vercel deploy switches to the **transaction pooler (port
        6543)**. Local dev is still on the **session pooler (5432)**, as logged
        under Stage 3. The locality check especially: it was proven against a
        connection that maps 1:1 to a backend, and PgBouncer's transaction mode
        recycles backends at each COMMIT. The expected result is unchanged
        (transaction mode makes leaking harder, not easier), but it costs
        seconds to confirm rather than assume. `check-due-dates.ts` matters
        because Vercel runs UTC — run it there with `TZ` unset.- [x] Round-trip reduction (2026-07-27) — measured, not estimated
  Prompted by "every navigation and every form submit feels slow". Measured
  first: on this laptop the database (`ap-south-1`) is ~60ms away and a
  Supabase Auth call is ~200ms, so **round trips are the unit that matters** —
  the milliseconds below are local and would shrink on Vercel in `bom1`, the
  counts would not. Turbopack was ruled out: compilation costs 0.1-1.6s on the
  *first* request per route per server start and 3-8ms after, and a production
  build was no faster than dev in steady state.

  **How it is measured.** `PRISMA_QUERY_LOG=<path>` (see `src/lib/prisma.ts`)
  appends every statement with its duration; `scripts/check-round-trips.ts`
  signs in (service-role magic link, no password needed), hits each page twice
  and counts what the second request issued. Prisma does not log `BEGIN`, so
  the totals add one round trip per `COMMIT`. Run it against a dev server
  started with the same variable.

  | page | before | after |
  |---|---|---|
  | `/dashboard` | 8 (2 transactions) | **4** (1) |
  | `/clients` | 9 (2) | **5** (1) |
  | `/clients/[id]` | 11 (2) | **6** (1) |
  | `/assignments/[id]` | 8 (2) | **4** (1) |
  | `/management` | 8 (2) | **4** (1) |
  | stage status submit | 16 (4) | **8** (2) |
  | `/api/documents/[id]/download` | 8 (2) | **5** (1) |

  Wall clock locally, same machine and network: pages ~880-1200ms → ~310-430ms,
  and a stage change 2.2-2.5s → 813ms.

  1. **The profile read is folded into the caller's transaction**
     (`src/lib/current-user.ts`). Half of every page's database time was one
     `users` row: `getCurrentUser()` opened a transaction for it and `withAuth()`
     opened another for the real query, and a transaction costs two round trips
     (BEGIN, COMMIT) before doing any work. `withAuth()` now reads the profile
     inside its own transaction.
     **On its own this changed nothing, and the measurement said so** — 8 round
     trips before and after. The layout renders before the page and calls
     `getCurrentUser()`, so it always won the race to read the profile and there
     was never anything left to fold. Proven on the one path with no layout
     above it, the document download route, which did drop 8 → 5 immediately.
     The fold is what makes item 2 pay off, not a win by itself.
  2. **The profile is cached per user for 60s** (same file), which is what
     actually removed the second transaction: the layout is served from memory,
     so the page's transaction is the only one. It is not an authorisation
     decision — RLS re-derives division and role from the user id on every
     statement; the cached row drives the header and the manage-only nav link,
     which is why 60s of staleness is affordable. Roles are set from invite
     metadata by the sync trigger and nothing in the app writes them.
     The cache hangs off `globalThis`, like the Prisma client, and that detail
     was found by measuring: a server action and the render that follows it are
     bundled into **different module layers**, so a plain module-level `Map` is
     instantiated twice and the action never sees what the render cached. The
     profile row was still being read on every submit until this moved.
     Cold path (first request of a process, or after 60s) is still 2
     transactions, because the layout reads first — 8 for a page, once a minute
     per user at most.
  3. **The proxy no longer re-validates an unchanged token** (
     `src/lib/supabase/middleware.ts`). One click is not one request: the router
     prefetches the links on whatever page it lands on, and each prefetch was
     paying its own ~200ms `getUser()`. A successful validation is now
     remembered for 60s keyed by the SHA-256 of the token it validated;
     `getSession()` (local, no network) is used only to get at that token, never
     to decide identity. Measured on one navigation plus three prefetches:
     proxy time per prefetch **175-505ms → 6ms**, burst 640ms → 25ms.
     Tokens within two minutes of expiry skip the cache entirely so refresh
     still happens through `getUser()`. Cost: a session revoked *at Supabase*
     stays usable for up to a minute; signing out in the app clears the cookie
     and is immediate.
  4. **`clients/[id]` no longer uses `include: { division: true }`.** Prisma
     resolves an include with a second SELECT, and the page already loads every
     division for its dropdown — two round trips for a name sitting in a list we
     were fetching anyway. 7 → 6 round trips.
  5. **A stage update revalidates only the assignment page.** It also
     revalidated `/dashboard` and `/management`; both are dynamic routes with
     nothing cached server-side, so that bought no freshness and made the router
     immediately re-fetch three routes (230-540ms each, measured in the
     browser). After: zero extra requests per submit. **Verified rather than
     assumed** — completed a stage, clicked "My assignments", and the dashboard
     showed "Next: Review" and 33% straight away.

  - **Verified after the changes:** `scripts/check-rls-multi-user.ts` passes in
    full (all three employees, database layer and HTTP layer, including the
    `/management` 404s and the signed-URL download) — worth re-running after any
    change here, since items 2 and 3 both cache things keyed to identity.
    Unauthenticated, garbage-cookie and forged-header requests all still redirect
    to `/login`. `next build` type-checks clean.
  - **Still on the table, not done:** the biggest remaining single cost is the
    ~200ms Supabase Auth call on the first request of each new token. Verifying
    the JWT locally (it is ES256, so `getClaims()` can check the signature
    against the project JWKS with no network call) would remove it everywhere,
    at the cost of not consulting Supabase about revocation at all. Not taken
    without a decision on that trade.
  - **Where to check these numbers next:** on a Vercel preview in `bom1`. The
    counts above are the durable result; the milliseconds are mostly the 2000km
    between this laptop and the database.
- [x] Trash: soft delete for clients and assignments (2026-07-27)
  Asked for as "a delete / trashcan option". Chosen shape: soft delete with a
  trash view and restore, deletion restricted to managers/supervisors.

  - **Migration `20260727120000_soft_delete_trash`** adds `deleted_at` to
    `clients` and `assignments`. Deleting stamps it, restoring clears it, and
    purging is a real DELETE — the only operation in the app that destroys
    anything, which is why it takes two deliberate steps to reach.
  - **Who may delete is enforced in the database.** For clients the existing
    `clients_write_managers` policy (FOR ALL, own division) already covers both
    the stamp and the purge. For assignments it could not: that table's UPDATE
    policy deliberately lets the assigned employee update their own row, and a
    policy sees either the old row (USING) or the new one (WITH CHECK), never
    both, so it cannot tell "changed the due date" from "set deleted_at". A
    BEFORE UPDATE trigger can, and does. **Demonstrated**, not assumed: an
    employee setting `deleted_at` on their own assignment gets
    `42501 Only a manager or supervisor can move an assignment to the trash`,
    and the row is unchanged.
  - **Hiding trashed rows is a filter, not a policy** — /trash has to read
    exactly the rows every other page hides, so "deleted" stays a state the
    queries select on while "who may delete" stays an access rule in Postgres.
    Every read was updated: both list queries, the assignment detail, the
    division overview (counts and lists), the client list and detail, the new
    assignment form, and the document download route.
  - **A trashed client takes its assignments with it** without stamping each
    one: the reads join `clients` already, so `c.deleted_at IS NULL` does it.
    Restoring the client brings them back. An assignment deleted on its own
    keeps its own stamp, and the trash lists it separately only while its
    client is not also trashed — otherwise the client's row already stands for
    it.
  - **/trash** (manager/supervisor only, 404 for employees like /management)
    lists both, with Restore and Delete permanently, each behind a
    confirmation. One statement, 4 round trips, same as the other pages.
  - **Purging removes the files too, and the order matters.** First cut had it
    backwards: it deleted the rows and then removed the objects. Storage's
    policies authorise a path by looking up the assignment it belongs to, so
    once that row is gone nobody can reach the objects — including us — and
    every file would have been left behind. Files now go first, and a Storage
    failure aborts the purge with the message rather than destroying records it
    cannot clean up after. The whole `<assignment_id>/` folder is listed rather
    than the paths in `file_url`, which also clears the orphans left by the
    known replace-file-with-a-different-name issue. **Verified end to end in
    the browser:** purging an assignment that had two objects in its folder (one
    of them exactly such an orphan) left 0 objects and 0 rows.
  - **`scripts/check-trash.ts`** proves the rules against the real database and
    the running app on a throwaway client it creates and purges: visible before,
    hidden from list/dashboard/overview-count after, present in the trash with
    the right assignment count, restored exactly as it was, employees refused at
    the database for both clients and assignments, /trash 200 for a manager and
    404 for an employee (with /dashboard 200 as the control), and cascade
    confirmed after the purge. All pass.
  - Also verified: `scripts/check-rls-multi-user.ts` still passes in full, the
    round-trip counts for the existing pages are unchanged by the new filters
    (4/5/6/4), and `next build` type-checks clean.
  - **Not done deliberately:** no auto-emptying of the trash on a timer, and no
    trash for documents or stages (they belong to an assignment and go with it).
- [x] Launch hardening: rate limiting, headers, password reset (2026-07-30)
  Prompted by a SaaS launch checklist. Most of it did not apply — this is an
  invite-only internal tool with no billing and no marketing site, so analytics,
  SEO, OpenGraph, Stripe and the launch-post items were dropped, and the SEO
  section was **inverted**: the firm's client list must never be indexed.
  Six items were real and are done below; four need a person and are listed at
  the end.

  1. **Rate limiting — there was none, anywhere.** A password could be guessed
     as fast as the network allowed. The reason Supabase's own limiter does not
     cover this is worth writing down: it is per-IP, and sign-in runs in a
     *server action*, so every attempt reaches Supabase from a Vercel function's
     address. It cannot distinguish an attacker's thousand guesses from ordinary
     traffic, and if it ever did trip it would lock out the whole firm at once.
     - Counters live in Postgres (`rate_limit_events`, migration
       `20260728100000`), not memory. An in-process Map divides the real limit by
       an unknown instance count — and this codebase has already been bitten by
       the subtler version, where a server action and the render after it are
       bundled into different module layers and a module-level Map is
       instantiated twice inside one process (see the profile cache). Not Redis:
       a second datastore and a paid dependency, against the standing "no
       caching layer" rule.
     - The table is owner-only: grants revoked explicitly (the 20260724102000
       default privileges would otherwise hand it to `authenticated` like every
       other future table) **and** RLS on with no policies. It is reached through
       the plain Prisma client rather than `withRLS()`, because the login path
       has no user id yet.
     - Budgets: 5 failures per email and 20 per IP in 15 minutes for login;
       3 per email and 15 per IP for password resets; 30 uploads and 120
       downloads per user per hour, which are resource limits rather than
       credential ones (an upload is billed storage, a download is a signed-URL
       call).
     - **Login records only failures, and clears the email budget on success.**
       Otherwise signing in correctly every morning would eventually lock you
       out, and a user who fumbles a password four times and then gets it right
       would spend the next quarter hour one typo from a lockout. The IP bucket
       is deliberately *not* cleared — it exists to bound a spray across many
       accounts, and one success does not speak to that.
     - Old rows are deleted by the same statement that counts them (disjoint
       WHERE clauses on one snapshot), so the table stays proportional to current
       activity with no scheduled job.
     - No fail-open path. The limiter shares the database every page needs, so
       "limiter unavailable" and "app unavailable" are the same outage.
     - `scripts/check-rate-limits.ts` — 14 checks, all pass. The ones that matter
       are the controls: that *checking* records nothing but three recorded hits
       do exhaust the same budget (so the first assertion cannot pass by
       measuring nothing), and that `authenticated` is refused on this table
       while still reading `clients` fine (so the denial is the grants, not a
       broken `withRLS`).
     - **Verified end to end in the browser too**, which is what caught that the
       first two attempts I thought had submitted had not: six wrong passwords
       against a non-existent address, and the sixth landed on
       `/login?error=throttled&wait=15` reading "Too many attempts. Please try
       again in 15 minutes." Probe rows deleted afterwards.
     - Gotcha worth keeping: ES imports are hoisted above the `dotenv` calls at
       the top of a script, so a static `import { prisma }` constructs the client
       before `DATABASE_URL` exists and fails with `database "johnjobsimon" does
       not exist`. The check scripts load those modules inside `main()`. `tsx`
       compiles these as CJS, so top-level await is not available either.

  2. **Security headers — none were set.** `next.config.ts` had only
     `devIndicators`. Added HSTS (a year, subdomains, no `preload` — that commits
     the apex domain and is the firm's call), `X-Content-Type-Options`,
     `Referrer-Policy`, `Permissions-Policy`, `X-Robots-Tag`, `X-Frame-Options`,
     and CSP split in two on purpose:
     - **Enforced:** only what cannot break a page — `frame-ancestors 'none'`,
       `base-uri`, `object-src`, `form-action`. `frame-ancestors` is the one that
       mattered: the app was framable by any site, so a signed-in manager could
       be walked onto "Delete permanently" under an invisible overlay.
     - **Report-only:** the full policy, including `connect-src` limited to self
       plus the Supabase origin, which is the directive that would surface an
       exfiltration attempt. `script-src` keeps `'unsafe-inline'` because Next
       inlines its hydration bootstrap; removing it means nonces stamped by the
       proxy, which is the next step and not this one. Written down rather than
       left implied, so the policy is not mistaken for finished.

  3. **noindex, in three places** — `src/app/robots.ts` (disallow everything),
     the `X-Robots-Tag` header on every response, and `robots` in the root
     layout's metadata. Three because they answer different questions: the file
     is advisory and only for crawlers that ask, the header binds, the meta tag
     is what a crawler already holding the HTML reads. `/robots.txt` had to join
     the proxy's public paths or it would 302 to `/login`.

  4. **Password reset — it did not exist.** A user who forgot their password
     needed an admin in the Supabase dashboard. Now `/forgot-password` →
     `/auth/confirm` → `/reset-password`.
     - `/auth/confirm` handles **both** link shapes, `token_hash`+`type` and a
       PKCE `code`, because which one Supabase sends depends on project
       configuration and a reset flow that works for only one of them is worse
       than one that works for neither.
     - No account enumeration: the request page says the same thing whether the
       address exists, sending failed, or the request was throttled. All three
       are logged.
     - 12-character minimum, no composition rules — length is what resists
       guessing, and character classes mostly produce "Password1!".
     - `signOut()` after a successful change, which defaults to global scope and
       revokes every refresh token. If the reset was prompted by a suspicion
       someone else had the old password, leaving their session alive defeats the
       exercise.
     - `/reset-password` is deliberately **not** a public path: by the time it
       renders, `/auth/confirm` has established a session, so the ordinary gate
       is what keeps a stranger off the page that sets a password. The page
       re-checks anyway.
     - New `NEXT_PUBLIC_SITE_URL`, because the reset link is the one place the
       app must know its own origin. Deriving it from the `Host` header would let
       a request carrying `Host: evil.example` produce a reset link pointing
       there. Supabase's redirect allow-list blocks that independently, so the
       two fail closed together; the variable stops us asking for the wrong thing
       at all. Falls back to the header in dev only.

  - **Bug found while verifying item 4: an open redirect, real, fixed.**
    `safeInternalPath()` rejected a leading `//` — the obvious check — and that
    is not enough. The WHATWG URL parser treats a backslash as a slash for
    http(s) URLs, so `next=/\evil.example` resolved through
    `new URL(next, request.url)` to `http://evil.example/`. Confirmed in node
    before fixing. Tab and newline are stripped before parsing and smuggle the
    same payload. The fix stops guessing at forbidden prefixes and uses the
    parser as the authority: resolve against a throwaway origin, require the
    origin to come back unchanged, and return the path rebuilt from the parsed
    parts. Worst possible placement for this bug — the confirm route is exactly
    where a visitor is expecting to be asked for a new password.
  - `scripts/check-auth-flow.ts` — 24 checks, all pass: who can reach what
    without a session (with `/login` reachable as the control), `/auth/confirm`
    refusing an unverifiable token, the nine hostile `next` payloads including
    the backslash regression, two legitimate paths as controls, and the headers
    present on all three new routes.
  - **Rollback plan written** (README, "Rolling back"). Vercel promotes an older
    deployment instantly; migrations do not come with it, and there is no
    `migrate rollback`. The rule: every migration must leave the previous
    deployment working — nullable or defaulted columns, no renames or drops of
    anything shipped code reads, a rename is two deploys.
  - `scripts/cleanup-rls-test-data.ts` for the pre-production fixtures: reports
    what it found and deletes nothing without `--confirm`, removes Storage
    objects before rows (the trash purge's lesson — Storage authorises a path via
    the assignment, so deleting the row first orphans the files), deletes the
    `public.users` rows explicitly because there is no FK to `auth.users` and the
    sync trigger only fires on INSERT, and re-checks that everything is gone.
    Dry run verified: finds 2 divisions, 1 client, 1 assignment, 3 profiles,
    3 auth accounts, 1 storage object. **Deliberately not run** — the
    verification scripts still need those fixtures.
  - Also: `AuthShell` extracted so the three signed-out pages cannot drift, and
    a "Forgot your password?" link added to the login card.
  - **Verified after all of it:** `next build` type-checks clean;
    `scripts/check-rls-multi-user.ts` passes in full (both layers, all three
    employees, including the signed-URL download through the new limiter);
    `check-rate-limits.ts` and `check-auth-flow.ts` pass. The
    `rate_limit_events` migration has been applied to the dev database.
  - **Still needs a person, cannot be done from here:**
    1. **Test a database restore.** Backups exist; a backup never restored is not
       a backup. Restore into a scratch project and confirm the data returns.
       This is the largest remaining risk to the firm's records.
    2. **Email provider + SPF/DKIM/DMARC.** Supabase's default SMTP is a few
       messages an hour from a Supabase address. Both invites and the new reset
       flow depend on it, so on the default sender they will rate-limit or land
       in spam. README step 5.
    3. **The Vercel deploy and its smoke test**, including the reset flow end to
       end — the one flow that cannot be verified locally, because it needs an
       email to actually arrive.
    4. **Walk a real person through onboarding** (invite → credentials →
       `/dashboard`); only scripts have ever done it.
    Plus the standing pre-production items: `AUTH_FORWARD_SECRET` and
    `NEXT_PUBLIC_SITE_URL` in Vercel, run the cleanup script, and re-run the
    locality and due-date checks against the transaction pooler.
  - **Considered and not done:** error alerting (Sentry — logs are structured but
    pull-only, so nobody is told), uptime monitoring, dependency scanning, a
    favicon (there is no `public/` directory at all, so `/favicon.ico` 404s),
    `loading.tsx` skeletons, an upload MIME allowlist, and the ESLint flat-config
    crash. All are "should", none are blocking.
- [x] Semantic colour tokens: black primary, warm neutrals (2026-07-31)
  Prompted by a look at an older project of mine (`money-leaks-detector`) whose
  UI reads better. The portable part of that was not any particular colour but
  the fact that its colours are *named by meaning* and declared once. This entry
  is that change only — no new functionality, no layout changes, no new
  dependency.

  - **The problem.** Every colour was a literal Tailwind palette class —
    `text-slate-500`, `bg-indigo-600`, `ring-rose-200` — repeated across 19
    files, 119 occurrences. A colour was defined in as many places as it was
    used, so changing one meant grepping and hoping, and the same idea ("this is
    finished work") was already spelled differently depending on the page.
  - **The scheme.** Declared once in `src/app/globals.css`, which now opens with
    a comment block explaining the whole system and annotates every token:
    - **Neutrals: warm grey (`stone` values), replacing blue-tinted `slate`.**
      Named by role rather than lightness — `canvas` / `surface` /
      `surface-muted`, `border` / `border-subtle` / `border-strong`, `ink` /
      `ink-muted` / `ink-subtle` — so a component asks for "the muted text
      colour" and cannot pick the wrong step of a scale. Warm because the status
      colours are the only things that should read as coloured, and a neutral
      with a blue cast quietly competes with the sky-blue "in review" state.
    - **Primary is black (`#111111`)**, replacing indigo: filled buttons, the
      brand mark, the active nav link. Deliberately achromatic — actions are the
      most frequent coloured thing on screen, and giving them a hue would put a
      fifth colour in competition with the four that carry status meaning.
    - **Four status families** — `success` emerald (done), `warning` amber
      (approaching), `info` sky (in flight), `destructive` rose (late or wrong,
      unchanged) — each with the same four members, `<name>` / `-soft` /
      `-border` / `-text`. The split exists because a badge is always the same
      recipe (soft background, matching ring, strong text), and hand-mixing
      those three from a raw palette is exactly how the old code drifted.
    - A colour means one thing and is never spent on anything else. That rule is
      written at the top of `globals.css`, because it is the part that decays.
  - **Every hardcoded palette class is gone from the app**: `ui.tsx`,
    `NavLinks`, `AuthShell`, the `(app)` layout and all page components now
    reference tokens only. Verified by sweep — `grep -rE
    "(slate|indigo|rose|emerald|amber|blue|sky|gray|zinc|stone)-[0-9]|bg-white|
    text-white" src --include="*.tsx"` returns nothing. Future colour changes
    touch one file.
  - **`@theme static`, not a bare `@theme`.** Found by measuring rather than
    assuming: with a plain `@theme`, Tailwind emits only the variables some
    generated utility happens to reference, and `--color-warning`,
    `--color-info` and `--color-destructive` were **absent from the cascade**
    because no solid fill of those three is used anywhere yet. That defeats two
    things this file is for — the palette being inspectable in devtools, and
    plain CSS being able to say `var(--color-…)`. `static` emits all of them;
    re-checked and all 29 are present.
  - **One real consequence of black, fixed rather than shipped.** Standalone
    links (the document Download link, "Forgot your password?", "Back to sign
    in") were indigo, which is what made them look like links; in black they are
    indistinguishable from the text beside them. Those now carry a persistent
    underline. Conversely, list-row title links kept `hover:underline` but lost
    their hover colour change — `text-ink` (#1c1917) to `text-primary` (#111111)
    is imperceptible, so it was dead code pretending to be an affordance.
  - **Verified in the browser**, not just built: all 29 tokens resolve in the
    live cascade; the five badge recipes (completed / in progress / requested /
    missing / pending) each resolve to the right background, text and ring; the
    login page renders with the warm canvas, black brand mark and button, and a
    real rose error notice. `next build` compiles and type-checks clean; no
    console or server errors. The signed-in pages were not clicked through —
    that needs credentials — but they use only the primitives verified above.
  - **Deliberately not done:** the rest of what that scan turned up — an icon
    set (`lucide-react`), the `Geist` webfont, a larger type scale and card
    padding, tinted-icon tiles. Those are follow-on UI work, not the colour
    scheme, and none of them were asked for here. *(Icons and Geist were done
    immediately after — see the next entry.)*
- [x] Icons and the Geist typeface (2026-07-31)
  The follow-on to the colour tokens, from the same scan. Again no new
  functionality: nothing changed about what any page does or queries.

  - **Geist replaces `system-ui`** (`src/app/layout.tsx`, via `next/font/google`,
    self-hosted at build time so there is no runtime request to Google and no
    flash of unstyled text). The old stack meant the app rendered in a different
    typeface on every operating system, so line lengths, table column widths and
    badge sizes all shifted depending on who was looking — the one thing a
    shared internal tool should not do. Geist Mono is wired up for exactly one
    job: the error-page reference id, which gets read aloud or copied character
    by character and needs unambiguous digits. Both are exposed as `--font-sans`
    / `--font-mono` in the `@theme` block, with the old stack kept as the
    fallback chain.
  - **Icons via `lucide-react`** — one dependency, tree-shaken. The rule,
    written at the top of `ui.tsx`: an icon is chosen for the *meaning*, and the
    same meaning gets the same icon everywhere. `STATUS_ICONS` sits directly
    beside `STATUS_STYLES` because they are two halves of one decision — colour
    says how urgent, the icon says what kind of state. Both are needed: the four
    status colours repeat across stages, documents and priority, so colour alone
    cannot separate "under review" from "in progress".
  - **Every icon is decorative and `aria-hidden`.** Each one sits beside text
    that already says the same thing, so nothing is lost on a screen reader.
    The one place the label is visually dropped — "Sign out" below `sm` — keeps
    it as `sr-only` rather than deleting it.
  - Covered: status and due-date badges, nav links, stat tiles (icon in a tinted
    square, tinted by the same "a zero is not a problem" rule as the number),
    empty states, `BackLink`, the stage list's completion tick, the document
    download link, the upload button (with a spinner while in flight — the only
    animation in the app, on the only action that genuinely takes time), and the
    primary action buttons on every form.
  - **Icon sizing lives in `BUTTON_BASE`**, not at the call sites, so a button
    cannot ship with an icon a step too large — that is exactly how the old
    hand-rolled class strings drifted.
  - **`NavLinks` takes an icon *name*, not a component.** It is a client island
    (it needs `usePathname`), and props crossing from a Server Component have to
    be serializable — a React component is not. `NAV_ICONS` inside that file is
    the only place the name turns back into something renderable.
  - **Regression found by looking, and fixed: the header nav was clipped.**
    With icons the four links need ~500px, but the inline nav switched on at
    `md` (768px), where the header has ~300px left after the brand and the user
    block — so "My assignments" had silently scrolled out of view and "Clients"
    was cut in half. Measured in the browser (`scrollWidth` 500 vs `clientWidth`
    297), not guessed. The breakpoint is now `lg`; below it the nav gets its own
    row, as it already did on phones.
  - **Verified signed in, not just built.** Rotated the throwaway
    `manager@test.local` password with `prisma/seed-test-user.ts` (idempotent,
    that account exists for this) and walked the real pages: nav icons and the
    active state, stat tiles with correct per-tone tints including a zero
    staying neutral, urgent/overdue/due-soon/requested badges, the stage list's
    green tick, progress bars (black in flight, emerald at 100%), and the
    documents empty state. Checked at 1280, 1100 and 375px. All six signed-in
    routes return 200 with icons present; no console or server errors;
    `next build` compiles and type-checks clean.
  - **Not done:** the larger type scale and card padding from the same scan, and
    tinted-icon treatment beyond the stat tiles. Those change layout rather than
    surface treatment and are worth deciding on separately. *(Type scale and
    padding were done next — see the following entry.)*
- [x] Type scale and card padding (2026-07-31)
  The last item from the `money-leaks-detector` scan. Layout only — no query, no
  action, no access rule was touched.

  - **A four-step type scale**, documented in a block at the top of
    `src/components/ui.tsx`: `text-2xl` page titles and headline numbers,
    `text-base` card titles and the primary line of a list row, `text-sm` body,
    `text-xs` annotations that must not compete. The old scale ran xl / sm / xs,
    which put a page title one step above a card title and a card title at the
    same size as the body under it — every screen read as a flat stack of
    equally important boxes, and the thing you had navigated to was not visibly
    the subject of the page.
    The sizes stay as literals in the primitives rather than becoming constants:
    each is used in exactly one place, and a constant with a single call site
    hides the value without buying anything.
  - **One new constant, `cardInset`** (`px-6`, exported from `ui.tsx`), used by
    `CardHeader`, `rowClass`, `EmptyState`, the stage and document rows, the
    add-document footer form, both delete panels, and the management table's
    edge columns. It earns its place: a card's contents only line up down its
    left edge if every one of them agrees, and that had already begun to drift —
    rows and headers agreed on `px-5` while the table's edge columns and the
    delete panels each hard-coded their own copy.
  - Vertical rhythm to match: card headers `py-3` → `py-4`, rows `py-3.5` →
    `py-4`, empty states `py-10` → `py-12`, forms `p-5 gap-4` → `p-6 gap-5`,
    stat tiles `px-4 py-3` → `px-5 py-4`, and the gap between cards `mb-6` →
    `mb-8`.
  - **The stat-tile label deliberately stayed at `text-xs`.** Those labels are
    long ("Documents outstanding") and five tiles share a row, so a step up buys
    a second line rather than legibility. Noted in the code so it does not get
    "fixed" later. The extra tile padding actually removed the wrap it already
    had.
  - **The header was left alone on purpose** — its own sizes and padding are
    unchanged. It is chrome, not content, and it is also the one place where a
    size bump has previously broken something (see the nav-clipping regression
    in the icons entry).
  - **Regression check on nav fit, at the three widths verified last time.**
    Measured rather than eyeballed: nav `scrollWidth` is **500px at all three**,
    unchanged from before these changes, because the header was not touched.
    1280px — inline in the header row, `clientWidth` 500, not clipped, all four
    items in view. 1100px — identical. 375px — nav on its own row, scrollable by
    design, first item fully visible, and the page itself does not overflow
    horizontally at any of the three.
  - **Alignment verified numerically**, which is the whole point of the shared
    inset: on the assignment detail page the Stages card's header and rows, the
    Documents card's header, empty state and footer form, and the delete panel
    all start at 25px from the card edge; on the management page all three cards
    agree, and the workload table's first and last columns sit at 25px on both
    the left and the right.
  - Also verified: all seven signed-in routes return 200 with no error boundary,
    no console or server errors, `next build` type-checks clean, and
    `scripts/check-rls-multi-user.ts` passes in full at both layers
    (`BASE_URL=http://localhost:3000`, since it defaults to port 3117).
  - **Gotcha for next time:** the browser tool's `computer` clicks land in
    *screenshot* coordinate space, not viewport space. Ref-based clicks on a
    scaled viewport silently missed their targets, the login fields stayed
    empty, and `required` then blocked the POST — which looked like "the form
    does not submit" rather than "the click missed". Take a screenshot first and
    click in its coordinates.
- [x] Assignment notes (2026-07-31)
  A free-text field on an assignment, for context that does not fit the fixed
  stage/document structure. Optional, plain text, one per assignment, no
  history and no rich text.

  - **Migration `20260731120000_assignment_notes`** adds `notes text` and
    `notes_updated_at timestamp(3)` to `assignments`. Both nullable with no
    default, nothing dropped or renamed, so it satisfies the rollback rule in
    the README: the previous deployment neither selects nor writes these
    columns and keeps running against a database that has them, and promoting
    an older Vercel build needs no database change to go with it.
  - **No new policy, and that is the interesting part.** The rule wanted here —
    the assigned employee, or a manager/supervisor in the client's division —
    already exists as `assignments_update_own_or_managers`, *verbatim*. Its
    predicate is also character-for-character the same as
    `assignments_select_own_or_division`. So "can see this assignment" and "may
    edit its note" are the same question, and the action's permission check is
    an RLS-filtered read of the row rather than a re-implementation of the
    division rule in TypeScript. Writing `employeeId === user.id ||
    canManage(user)` would have put a second copy of the rule in the app, which
    is the drift this project has avoided elsewhere (see the management view).
    The database is still the boundary: the UPDATE runs under the write policy,
    so a wrong app check would be refused there anyway. What the read buys is a
    truthful 404 instead of "0 rows updated" surfacing as "Something went
    wrong".
  - No new grants needed either — 20260724102000 granted on the *table*, and
    table-level privileges cover columns added later. The
    `assignments_soft_delete_privilege` trigger is unaffected: it raises only
    when `deleted_at` itself changes, so an employee saving a note does not
    trip it.
  - **Timestamp semantics.** `notesUpdatedAt` is stamped only when the text
    actually changes, so re-saving identical text does not rewrite history that
    did not happen. Clearing a note *is* a change and does stamp it — which is
    why the page keys "No notes yet" off the timestamp being null rather than
    off the text being empty. Empty and whitespace-only are stored as NULL, so
    "no note" has one representation rather than two.
  - **UI**: a Notes card on the assignment detail page between Documents and
    the delete panel — most-structured to least. It uses the existing
    `cardInset` and type scale; the one addition is `textareaClass` in `ui.tsx`,
    which is `inputClass` plus a min-height and vertical-only resize, so no new
    spacing or colour values were introduced. The textarea is keyed on the
    timestamp for the same reason `StatusSelect` is keyed on its status: React
    does not re-apply `defaultValue` to an element already on the page.
  - 2000-character ceiling in Zod (`MAX_NOTES_LENGTH`), mirrored onto the
    textarea's `maxLength` as a courtesy — the server check is what decides.
  - **Verified against the real database**, signed in as the test manager:
    "No notes yet" on a fresh assignment; saving trims surrounding whitespace
    and switches to "Last updated 31 Jul 2026, 16:18" (Asia/Dubai, like the
    trash page); re-saving identical text left `notes_updated_at` byte-identical
    at `12:18:46.513Z`; a whitespace-only save stored NULL, stamped a new time
    and correctly still said "Last updated" rather than "No notes yet"; and a
    2001-character payload (set past `maxLength` programmatically) was rejected
    with "Notes must be 2000 characters or fewer." and wrote nothing.
  - **Both halves of the permission rule demonstrated at the database**, each
    with a control. Employee A can read and write the note on their own
    assignment; Employee B — same division, no assignment for that client —
    gets `null` on read and 0 rows on write, as does Employee C in another
    division, and the note is still A's afterwards. The manager-of-division
    branch was masked in the fixtures because every assignment in the manager's
    division is also assigned to the manager, so `employee_id = auth.uid()` was
    always true; it was isolated by temporarily pointing one assignment at
    another employee (the policy keys off the *client's* division, not the
    employee's), confirming the manager can then read and write it while an
    other-division employee still cannot, and restoring the fixture afterwards.
  - **Scope of that check, stated plainly:** the action's `notFound()` refusal
    branch was not exercised through the UI, because reaching it means forging
    a server-action call carrying another assignment's id. What is proven is
    the decision it rests on — the RLS-filtered read returns null for exactly
    those users — plus the `unstable_rethrow` pattern it uses, already proven
    in this codebase when the document download route swallowed a redirect.
  - **Regression check requested and done.** Card alignment on the assignment
    detail page is unchanged: Stages, Documents, **Notes** and Delete all start
    at 25px from the card edge. Nav is untouched — nothing was added to the
    header — and at 1280/1100/375px it is not clipped, all items are in view,
    and the page never overflows horizontally. Worth recording so the number is
    not mistaken for a regression next time: nav `scrollWidth` reads ~498px on
    `/assignments/[id]` and ~501px on `/dashboard`, because the active nav link
    is `font-semibold` and no nav item is active on an assignment page. That
    variation is pre-existing and has nothing to do with notes.
  - Also: `next build` type-checks clean, no console or server errors, and both
    `scripts/check-rls-multi-user.ts` and `scripts/check-trash.ts` pass in full
    (`BASE_URL=http://localhost:3000`).
  - **Cost:** no extra round trip on the page — the two columns joined the
    existing single-statement `findAssignmentDetail`. Saving a note is one
    transaction of two statements (the permission read, then the update), and
    it revalidates only the assignment page.
- [x] Full service catalog: 21 services in 3 categories (2026-07-31)
  The catalog went from the single "Accounting" placeholder to the firm's real
  service list. **Every stage list except Accounting & Bookkeeping's is a draft
  default and is marked as such in `prisma/seed.ts` — they have not been
  confirmed with the manager and are expected to change.**

  - **Count: 21, not 20.** The list as supplied has 8 accounting, 5 tax
    consultancy and 8 business consultancy services, which is 21 — the "20" in
    the request is one short of its own list. Seeded all 21 as written, since
    the itemised list is the specific thing and the total was the summary of it.
    Worth settling with the manager which count is right, in case an item on
    the list is one that was meant to be dropped.
  - **"Accounting" was renamed, not replaced** (`renameLegacyAccountingService()`
    runs before the upserts). Five existing assignments reference that service
    by id; upserting the new name on its own would have inserted a 22nd row and
    left them under the old one. Its stages (Data Entry → Review → MIS) are
    untouched — it is the only list the brief confirms.
  - **A migration *and* a seed change, and the split is the point.** Expanding
    the catalog is data and lives entirely in `prisma/seed.ts`, which is how
    services and stage templates have always been created. The one thing a seed
    cannot do is add a column, so migration `20260731140000_service_category`
    creates the `ServiceCategory` enum (`accounting` / `tax_consultancy` /
    `business_consultancy`) and adds `services.category`, NOT NULL defaulted to
    `accounting`. Defaulted rather than nullable so no read has to handle a
    missing category, and it backfills the one pre-existing row correctly.
    Satisfies the rollback rule: nothing dropped or renamed, and the previous
    deployment neither selects nor writes the column.
  - **No new policy, no new grants.** `services` is catalog data covered by
    `services_select_authenticated` (20260724101500), and 20260724102000 granted
    on the *table*, which covers columns added later. The category is grouping
    only — it carries no access rule and no workflow behaviour.
  - **Stage generation is unchanged.** `createAssignment` still copies the
    service's `stage_templates` rows into Stages in one transaction. Nothing in
    that path knows about categories, and nothing about it was edited.
  - **The seed is idempotent and converging**, which matters because these lists
    are going to be revised: services upsert by name, templates by
    (serviceId, order), and templates past the end of a list are deleted, so
    shortening a list does not leave a trailing stage behind. Re-running it a
    second time produced the same 21/78 with no rename and no drift.
  - **Category is stored but not yet shown.** The service dropdown on
    `/assignments/new` is still a flat `orderBy: name`. Grouping a 21-item
    select by category is the obvious next UI step and was deliberately left
    out — the request was to make grouping possible, not to do it.
  - **Verified against the real database and in the browser** as the test
    manager: all 21 rows present with the right category and the exact stage
    lists in order (78 templates total); the renamed row still carries its 5
    assignments; the dropdown offers all 21; and creating an assignment on
    "Liquidation/De-registration" auto-generated Application → Clearance
    Collection → Filing → Deregistered, 0 of 4 complete. Throwaway assignment
    deleted afterwards. `next build` type-checks clean, no console errors, and
    no server errors after sign-in (the `refresh_token_not_found` lines in the
    dev log predate it — a stale cookie from an earlier session).
  - **Not done:** the category is not surfaced anywhere in the UI yet, and the
    draft stage lists still need the manager's review. *(Grouping the dropdown
    was done immediately after — see the next entry.)*
- [x] Service dropdown grouped by category (2026-07-31)
  The UI half of the catalog expansion. One select changed; no query cost, no
  new access rule, nothing else touched.

  - **`<optgroup>`, not disabled heading options.** The browser renders a real
    group whose label cannot be selected, and a screen reader announces it with
    each option — a disabled `<option>` styled as a heading is a selectable
    control pretending not to be one.
  - **`src/lib/service-category.ts`** holds the labels and the order, because
    the enum value (`tax_consultancy`) is not what a person reads and the next
    page to show a category must not spell it differently. `groupByCategory()`
    is generic over `{ category }` rather than taking a Service row, so a caller
    can select only the columns it renders — which `/assignments/new` now does
    (`id`, `name`, `category`).
  - **Category order is the firm's, not alphabetical**: Accounting (8), Tax
    Consultancy (5), Business Consultancy (8) — most work to least. Alphabetical
    would put Business Consultancy second. Within a group the order is still the
    query's `name asc`. `CATEGORY_ORDER` is derived from the label map and typed
    as the enum, so adding a category to the schema without labelling it is a
    type error rather than a service that silently disappears from the dropdown.
    Empty categories are dropped, so an unused service line shows no heading.
  - **Verified in the browser** signed in as the test manager: the select
    contains exactly three `<optgroup>`s in that order with 8 / 5 / 8 options,
    21 total, and still defaults to Accounting & Bookkeeping. Submitting through
    the grouped select still creates the assignment and its stages from the
    template (Accounting Supervision → Review Setup → Periodic Review →
    Sign-off); the throwaway rows were deleted and the assignment count is back
    to its original 5. `next build` type-checks clean, no console errors.
  - **Gotcha, again, and worth the sharper note this time** — the icons entry
    already records that `computer` clicks use screenshot coordinates. What it
    does not say is that the two spaces can differ *mid-session*: here the
    viewport was 1280x800 while the screenshot came back 688x430 (~1.86x), and
    clicks at either coordinate space missed the submit button while still
    landing somewhere live, which created two assignments on the wrong service
    before it was noticed. Check the reported screenshot size against the
    reported viewport size before clicking, and confirm the effect rather than
    assuming a click that produced no navigation did nothing.
  - A native select's open popup is drawn by the OS and does not appear in
    screenshots, so the grouping was verified from the DOM rather than a
    picture.
- [x] Employees can create their own assignments (2026-08-01)
  Creating an assignment was manager/supervisor-only. Any employee can now
  create one **for themselves**, on a client that is **already onboarded**, in
  their **own division**. No approval step — it is active immediately, exactly
  like a manager-created one. Managers/supervisors lose nothing.

  - **The stated assumption — "this needs no RLS change, just an INSERT-time
    check" — was wrong, and testing it rather than reading it is what found
    that.** Employee A, inserting an assignment for themselves on a client they
    already worked on, was refused by *three* separate things:
    1. `assignments_write_managers` — `42501 new row violates row-level
       security policy for table "assignments"`. Manager-only, full stop.
    2. `stages_insert_managers` — the same 42501 on `stages`. Stages are
       generated in the same transaction, so with only (1) fixed the whole
       transaction would still roll back. Two independent blockers; fixing
       either alone fixes nothing, and (2) is the one that reading the
       assignments policies would miss.
    3. `clients_select_division` — an employee could not even *see* a client
       they had no assignment for. Proven with a throwaway onboarded client in
       that employee's own division: invisible, then deleted. Without this one
       the feature only ever lets an employee add a second service to a client
       a manager already gave them.
  - **(3) was a decision, not a detail, and was asked before being made.**
    Widening client visibility means every employee can see the division's
    onboarded client list — names, TRN, contacts. Confirmed as wanted. What it
    does *not* widen is the work: an employee still sees only their own
    assignments, documents and stages on those clients, which is the assertion
    that had to keep passing and did.
  - **Migration `20260801100000_employee_create_assignments`** rewrites the
    three policies above, adds `client_is_onboarded()` (a SECURITY DEFINER
    lookup, like `client_division_id()` beside it — a policy on `assignments`
    reading the RLS-protected `clients` directly is exactly the recursion fixed
    in 20260724103000), and keeps every predicate scoped to the caller's own
    division. Rollback-safe: each new policy is strictly *wider* than the one it
    replaces, with the manager branch unchanged, so the previous deployment
    keeps working against a database carrying them.
    - The `employee_has_assignment_for_client()` branch on clients is **kept**
      rather than replaced by `onboarding_approved`. An employee can be assigned
      to a client mid-onboarding, and can see it today; swapping the branch out
      would have quietly removed that.
    - The onboarding requirement is on the **employee branch only**. Managers
      could always create work on a client mid-onboarding (the form warns, it
      does not block), and tightening that here would be an unrelated
      restriction smuggled into this migration. Asserted as a regression.
  - **The self-assign rule is enforced twice, and the copies are not
    redundant.** The policy is the boundary and would refuse a forged row even
    if the action were bypassed. The check in `createAssignment` exists so the
    refusal is a sentence — without it a 42501 reaches `runAction` and becomes
    "Something went wrong. Please try again.", which is both useless and false,
    since retrying cannot help. Same reasoning for the onboarding check, which
    re-reads the client rather than trusting a form that may be stale.
  - **UI**: the employee-selector is a disabled field showing the caller's own
    name plus a hidden input carrying their id — a disabled control submits
    nothing, so both are needed. Managers keep the full dropdown. On a client
    pending onboarding an employee gets the explanation and **no form** rather
    than a form that cannot succeed; a manager still gets the form and the
    existing warning. The "New assignment" button on client detail is no longer
    `canManage`-gated — it now shows to anyone who could actually use it, while
    editing the client and approving onboarding stay manager-only.
  - **`scripts/check-employee-assignments.ts`** — 18 checks at both layers, all
    pass, on throwaway clients it creates and removes (in a `finally`, so a red
    run leaves nothing behind). The controls are the point: A *can* create for
    themselves on an onboarded client and the stages *do* generate, so the four
    42501s around them cannot be a broken fixture; and the honest POST differs
    from the forged one only in `employeeId`.
  - **Two harness traps worth recording, because both produced a confident
    wrong answer first.** A plain POST to a page does **not** invoke a React
    server action — Next re-renders and returns 200, which looks exactly like
    "the action ran and refused". Nor is urlencoded enough: these forms are
    `encType="multipart/form-data"`, and the `$ACTION_ID` field is only honoured
    on a multipart body. Until both were fixed, three checks failed while the
    code was correct. The paired "…and wrote nothing" row counts are what
    distinguish a real refusal from a request that never reached the action.
  - **`scripts/check-rls-multi-user.ts` updated, deliberately.** Two of its
    assertions flipped — B now sees A's client at both layers — and that is the
    change, not a regression: A's client is onboarded and B is in the same
    division. Run first *before* editing it, to see exactly which two moved and
    confirm nothing else did. C (other division) is unaffected, and B still gets
    null/404 for A's assignment, document and stages.
  - **Regression, verified not assumed:** a manager can still assign to another
    employee with the priority and due date they chose and full stage
    generation (end to end over HTTP), still create on a client pending
    onboarding, and still sees the full employee dropdown and the grouped
    service list in the browser. `check-trash.ts` passes in full,
    `check-rls-multi-user.ts` passes with the two updated expectations, and
    `next build` type-checks clean with no console or server errors.
  - **Walked in the browser as employee A**: "New assignment" now offered on the
    client page while Details stays read-only, the assigned-employee field shows
    "RLS Employee A" disabled with no dropdown, creating it landed on the
    assignment with Data Entry → Review → MIS generated, and it appeared on
    their own dashboard. Throwaway assignment deleted; the count is back to 5.
  - **Not done:** nothing in `/management` changed — an employee-created
    assignment shows up in the division overview like any other, which is what
    a manager should see. No notification to the manager that an employee
    created work; if that is wanted it is a separate piece.
- [x] Editable deadline/priority + workload drill-down (2026-08-01)
  Two requests in one pass, plus a real bug the second one's regression check
  turned up. **No migration and no new policy for any of it** — and that claim
  was tested rather than read off the policy text, because the last time it was
  assumed (20260801100000) it turned out to be three separate refusals.

  **1. Deadline and priority are editable after creation.**
  - A "Deadline and priority" card on the assignment detail page, placed first
    so the page still runs most-structured to least. Two fields and a save.
  - **Only those two fields, deliberately.** Client, service and assigned
    employee stay fixed: the first two fix the stage list that has already been
    generated and partly completed, and re-pointing `employee_id` is exactly the
    "put work on a colleague's plate" move `createAssignment` refuses an
    employee. Changing any of them is deleting the assignment and creating
    another, which the trash already makes possible without calling it an edit.
    `assignmentScheduleSchema` is a new schema rather than a reuse of
    `assignmentSchema`, so those ids are not even accepted on the request —
    asserted over HTTP, by posting them and confirming nothing moved.
  - **Who may edit: the same rule as notes, enforced the same way.** The
    RLS-filtered read *is* the permission check, because
    `assignments_select_own_or_division` and `assignments_update_own_or_managers`
    carry an identical predicate — so "can see it" and "may reschedule it" are
    one question, and the app holds no second copy of the division rule. The
    UPDATE still runs under the write policy, so the database stays the
    boundary; the read buys a truthful 404 instead of "0 rows updated" surfacing
    as "Something went wrong".
  - The soft-delete trigger is not in the way: it raises only when `deleted_at`
    itself changes, so an employee rescheduling their own work does not trip it.
  - Clearing the date is supported and means "no deadline" — the state the
    create form produces when the field is left blank. `toDateInputValue()` was
    added to `due-date.ts` rather than formatting at the form, because the value
    must be read in **UTC** for the reason that file already documents;
    formatting it locally would offer the wrong day in the picker and shift the
    deadline on save.
  - Both controls are keyed on their saved value, like `StatusSelect` and the
    notes textarea — React does not re-apply `defaultValue` to an element
    already on the page. Confirmed in the browser: the refs change after a save.

  **2. "Workload per employee" drills down.**
  - Each name in the table links to `/management/employees/[id]`, showing that
    employee's open assignments — the same `status <> completed` set the row
    counts, so the list length matches the "Open" number that was clicked.
  - **The link is on the name, not the `<tr>`.** A row cannot contain an anchor,
    and wrapping every cell would announce five links to the same place; the
    existing row hover is what makes the strip read as one target.
  - `findMyOpenAssignments` → **`findOpenAssignmentsForEmployee`**: the name was
    a lie the moment a manager could ask for someone else's list. RLS decides
    whether that is allowed, so there is no second rule in the query.
  - **The row rendering was extracted, not rewritten** —
    `src/components/AssignmentList.tsx`, now shared by the dashboard and the
    drill-down, so what a manager sees when they click an employee is
    character-for-character the row that employee reads on their own dashboard.
    Deliberately *not* used by the client detail page or the management overdue
    list: those lead with a different field because the reader already knows the
    one this component leads with, and a prop for "which line goes first" is a
    component that no longer decides anything.
  - **No new policy, demonstrated.** `users_select_division_for_managers` makes
    an out-of-division employee resolve to null (→ 404) and
    `assignments_select_own_or_division` scopes the list, so the page repeats no
    division rule of its own. The `canManage` gate on top is the same one
    `/management` carries, for the same reason.

  **3. Bug found by the regression check: due dates in the division overview
  were a day early on any non-UTC server. Real, fixed.**
  - Noticed because the same assignment read "Overdue by 9 days" on `/management`
    and "Overdue by 8 days" on `/dashboard`. `due_date` is `timestamp` with no
    zone, and `json_build_object` renders it as `"2026-08-07T00:00:00"` — no Z,
    no offset — which `new Date()` parses as **server-local**. On this laptop
    (Asia/Dubai) that became `2026-08-06T20:00Z`, and `dueDateInfo`, which reads
    a due date in UTC on purpose, then reported the day before.
  - **The mirror image of the bug fixed in `due-date.ts`**, and worth naming as
    such: that one was correct on a Dubai laptop and wrong on Vercel; this one is
    correct on Vercel (UTC, where the local parse happens to agree) and wrong
    everywhere else — so looking at production could never have caught it.
  - Fixed in the SQL with `at time zone 'UTC'`, which makes the JSON carry
    `+00:00` and pins the parse wherever it runs. Applied to all three
    json_agg timestamps in `queries.ts`, because it is one bug with three call
    sites: the overdue list's `dueDate`, the trash's `deletedAt` (printed in
    Asia/Dubai, so it was off by the server's offset and could cross midnight),
    and a stage's `completedAt`.
  - `scripts/check-json-timestamps.ts` re-runs itself under **TZ=UTC and
    TZ=Asia/Dubai** and requires the same answer from both — neither zone alone
    can catch this. Its control is the design: alongside the real query it parses
    the **unfixed** expression and asserts that under Asia/Dubai it disagrees by
    exactly 4h (0h under UTC), so the script cannot pass by measuring nothing.
    Every assertion compares a json_agg value against the same instant read as a
    plain column, which the driver maps itself — the reference is the database,
    not a hardcoded date.

  - **New check scripts, all passing.** `check-assignment-schedule.ts` (15
    checks) proves both halves of the edit rule at the database and through the
    real action: A can reschedule their own and clear the date; B (same
    division) and C (other division) move 0 rows and the row still holds what A
    left; and the **manager branch was isolated** the way the notes check did it
    — every assignment in the manager's division is also assigned to the
    manager, so `employee_id = auth.uid()` masks the division branch until one
    assignment is temporarily pointed at somebody else (the policy keys off the
    *client's* division), with C refused on that same row as the control, then
    the fixture restored. `check-workload-drilldown.ts` (21 checks) covers
    manager 200 / other-division 404 / nonexistent 404, all three employees
    404 even for their own id, and — asserted directly, because it is what would
    leak if the `canManage` gate were ever removed — that the query underneath
    returns nothing when a non-manager asks for a colleague.
  - **Harness gotcha, and it contradicts what `check-employee-assignments.ts`
    looks for.** An *unbound* server action renders one `$ACTION_ID_<hash>`
    input; a **bound** one (`action.bind(null, id)`, which is how every action on
    the assignment page is wired) renders `$ACTION_REF_n` plus one `$ACTION_n:i`
    per bound argument, and searching for `$ACTION_ID_` finds only the layout's
    Sign out button. The schedule check therefore takes the hidden fields
    wholesale from the form and HTML-decodes them, since the bound arguments
    carry JSON inside an attribute.
  - **Regression, measured not eyeballed.** Card alignment is unchanged: on the
    assignment page "Deadline and priority", Stages, Documents, Notes and Delete
    all start at 25px from the card edge, and on `/management` all three cards
    plus the workload table's first and last columns still sit at 25px. Type
    scale unchanged (h1 and stat values 24px, card titles 16px). Nav
    `scrollWidth` 498 = `clientWidth` at both 1280 and 1100, not clipped, and no
    horizontal overflow at 1280/1100/375 — the header was not touched. The five
    Division Overview stat tiles read the same before and after (5/1/1/0/0).
  - **Also verified:** `check-rls-multi-user.ts`, `check-trash.ts`,
    `check-employee-assignments.ts` and `check-due-dates.ts` (both zones) all
    pass in full; `next build` type-checks clean; no console errors and no new
    server errors (the `refresh_token_not_found` lines are the check scripts
    rotating passwords out from under old sessions, as before).
  - **Not done:** a schedule change still revalidates only the assignment page,
    like a stage change — `/dashboard` and `/management` are dynamic and
    re-render on navigation. No history of who changed a deadline or when;
    `notes_updated_at` has no equivalent here and was not asked for.
- [x] Security audit against a standard vibe-code checklist (2026-08-04)
  Checked the app against a 10-point public checklist (RLS on every table,
  service-role key never client-side, no committed secrets, anon key not
  relied on alone, every API route checks the caller, private storage buckets,
  server-side validation, rate limiting on anything costly, no leftover
  debug/test surfaces, a key-rotation plan). Verified each item against the
  actual code and migrations rather than trusting this log — most were already
  covered by earlier stages. Three gaps found, all now closed or explicitly
  deferred:

  1. **The rotated DB password was still readable in git history — fixed.**
     The Stage 1 entry documented rotating the leaked credential but
     deliberately left the old plaintext value in three merged PRs' history,
     reasoning the repo was private and the value was already dead. Re-examined
     because "treat a leaked key as public forever" is exactly what that
     decision was weighing against, and a repo's visibility or ownership can
     change (this repo had in fact already moved from `Maximum1789` to
     `JohnJobSimon` on GitHub). Rewrote history with `git filter-repo
     --replace-text` on a `--mirror` clone (never touched the working copy
     directly, so the risk of losing uncommitted work was structurally
     avoided), verified the string `123Maximum1789*` had zero matches across
     all 28 commits on all 13 branches before pushing anything, then
     `git push --mirror --force`d every branch. Local branches (all 12 feature
     branches plus `main`) were reset to the rewritten remote and the reflog
     expired + gc'd so no old blob survives even on this machine.
     **Known residual exposure, not fixable from here:** GitHub rejected the
     mirror push to `refs/pull/*/head` for all 14 PRs ("deny updating a hidden
     ref") — those are server-managed snapshots of each PR's pre-merge
     commits, and GitHub keeps them independent of what the branches point to.
     The old password is very likely still fetchable from those refs
     (`git fetch origin refs/pull/14/head`) by anyone with read access to the
     repo, and only GitHub itself can purge them. Since the credential was
     already rotated and dead, the residual risk is that the *pattern* and the
     project ref (`qvycziyswnqpjkmugyad`) stay recoverable, not that the
     current database is reachable. If this needs to be fully closed, contact
     GitHub Support to request cache-clearing of the PR refs — filing that
     request was not done here.
  2. **Document uploads had no file-type check — fixed.** Only size was
     validated (`documentUploadSchema` in `src/lib/validation/document.ts`).
     Added an allow-list (PDF, the four common image types, Word, Excel) as a
     fourth `.refine()`, same pattern as the existing size check. Lower
     severity than it might look: downloads are signed URLs served from the
     Supabase storage origin, not this app's own origin, so this was never a
     same-origin stored-XSS path — it closes off using the bucket to host
     arbitrary content (an HTML phishing page, a binary) behind a
     trusted-looking signed link. `next build`/`tsc --noEmit` clean; no UI or
     route changed, so nothing new to click through in the browser.
  3. **Test accounts and Vercel secrets — confirmed still open, left as-is by
     choice.** The three RLS test users, two test divisions and one test
     client are still live; `scripts/cleanup-rls-test-data.ts --confirm` was
     not run because the verification scripts in this log still depend on that
     fixture data pre-launch. `AUTH_FORWARD_SECRET` and `NEXT_PUBLIC_SITE_URL`
     are still unset in Vercel — no Vercel deploy has happened yet, and setting
     them needs the Vercel dashboard, which is outside what this session can
     reach. Both are already on the pre-production checklist earlier in this
     log; nothing new to track, just re-confirmed as still open.
- [x] Employee management module (2026-08-04)
  So the firm never opens the Supabase dashboard for ordinary staff changes.
  Invite, resend, suspend, reactivate, reset password, remove — plus a searchable,
  filterable, sortable list. Manager/supervisor only, scoped to their own division.

  - **This is the first application code to hold the service_role key, and that
    reverses a documented decision.** The README previously said "do not add
    `SUPABASE_SERVICE_ROLE_KEY` to Vercel — no app code reads it". Creating a
    login, sending an invitation and banning an account are exposed by Supabase
    *only* to service_role, so there is no RLS-friendly alternative; the choice
    was to add it or not build the feature. What contains it:
    `src/lib/supabase/admin.ts` is the only module that reads the key, it is
    guarded with `import "server-only"` (a client component importing it fails
    the **build**, not at runtime), the variable has no `NEXT_PUBLIC_` prefix,
    and nothing in that file makes an authorisation decision. README updated in
    both env tables — the old text would have left the feature dead on deploy.
  - **Every admin call is preceded by an RLS-filtered read of the target.**
    `requireManagedEmployee()` is the gate: the policies decide whether the
    caller can see that row at all, so a forged id from another division comes
    back empty and the action 404s before any Supabase call. The app never
    compares division ids in TypeScript. Writes to `users` still go through
    `withAuth`, never the admin client.
  - **Migration `20260804120000_employee_management`** adds
    `EmployeeStatus` (invited/active/suspended), plus `status`, `phone`,
    `invited_by` (FK to users, ON DELETE SET NULL — a manager leaving must not
    erase who they hired), `invited_at`, `last_login_at`, `deleted_at`. `status`
    defaults to `active` so every pre-existing user keeps working. Nothing
    renamed or dropped, so the rollback rule holds.
  - **`users` had SELECT policies only** — nothing in the app could write it.
    Added `users_update_managers` (own division, in both USING and WITH CHECK,
    so a manager can neither reach into another division nor move somebody out
    of theirs). Deliberately **no INSERT policy** (rows are created by the sync
    trigger as a consequence of an auth account existing) and **no DELETE
    policy** (removal is a soft delete, which is an UPDATE).
  - **The escalation guard is a trigger, not a policy.** The update policy
    necessarily covers the caller's own row — a manager's row is in their own
    division — which on its own would let them change their own role, division,
    or status. A policy sees the old row or the new one, never both;
    `enforce_user_self_edit_limits` sees both. Same shape as the assignment
    soft-delete trigger from 20260727120000. `auth.uid()` is null for owner
    connections, so seeds and the login recorder are unaffected.
  - **The invite path needed its own check, and this is the subtle one.**
    Creating an employee is not an INSERT the app performs — it is a consequence
    of Supabase inserting into `auth.users`, and `handle_new_auth_user` is
    SECURITY DEFINER, so **RLS is never consulted anywhere along that path**. A
    tampered division field on the invite form would have placed an account in a
    division the inviter has no rights over and no policy would have seen it. The
    trigger now refuses unless the inviter exists, is a manager/supervisor, and
    is in the division being invited into. Demonstrated: both refusals fire, with
    a legitimate invite as the control.
  - **First login flips invited → active** in `src/lib/account-status.ts`, called
    from the login action. On the plain Prisma client for the same reason
    `rate-limit.ts` is: routing it through RLS would mean giving `users` a
    self-UPDATE policy, and a policy that lets a row edit itself is exactly the
    shape that has to be reasoned about carefully for `role` and `division_id`.
    A suspended account is never reactivated by signing in — the updateMany
    matches `invited` only.
  - **Suspension is enforced in three places, and testing showed which one
    actually fires.** Assumed the app-level status check in `requireProfile`
    would catch a live session; it does not, because Supabase's ban invalidates
    the access token immediately and the *proxy* rejects the request first (bare
    `/login`, no error param). The app check was therefore isolated in the test
    by suspending in our column **without** banning — otherwise it could have
    been dead code and every assertion would still have passed. It covers the
    window where a token is still valid and the case where the Supabase call
    failed and was logged but swallowed.
  - **Known, asserted rather than hidden:** a session whose profile was cached in
    that server process within the last 60s survives suspension until the entry
    expires. `suspendEmployee` calls `forgetCachedProfile()`, which closes it in
    the process that handled the click; another instance waits out the TTL. The
    check script asserts this explicitly so the trade-off cannot change silently.
  - **Removal is a soft delete**, because `assignments.employee_id` is a foreign
    key here — a hard delete would orphan or cascade away completed work, which
    an accounting firm has to keep. Refused outright while active assignments
    exist, with the count in the message. Re-inviting a removed address
    **restores the same row** (same id, so history still resolves) rather than
    creating a duplicate, which the unique email would have rejected anyway.
  - **Bug found by clicking through, not by the script: reactivate demoted
    established users.** `lastLoginAt === null` looked like "never signed in",
    but every account predating this migration has a null there while being
    perfectly established — so suspending and restoring one would have marked it
    `invited` and offered to resend an invitation it never had. `invited_at` is
    only stamped when an invitation is actually issued, so the pair distinguishes
    the three cases. Extracted to `src/lib/employee-status.ts` to be testable,
    with the pre-migration cohort as an explicit regression assertion.
  - **Bug found the same way: a failed invitation email reported a restore as a
    failure.** The restore path brings the account back *before* sending, so a
    send failure produced a red banner next to a colleague who was visibly back
    on the list. `sendInvitationEmail` now returns a message instead of
    redirecting, and each caller decides — a resend fails hard (nothing else
    happened), a restore succeeds with the email problem named.
  - **Third occurrence of the nav-clipping regression, and it was found by
    measuring.** Adding "Employees" takes the nav to 622px; the header keeps
    ~473px for the brand and user block, so the inline nav needs ~1095px. At `lg`
    (1024px) it had 551px and **"Trash" was silently cut off**. Breakpoint moved
    `lg` → `xl`, with the measurement written into the comment so the next person
    adding an item knows the number rather than rediscovering it.
  - **Rate limiting** on invites/resends (20 per manager per hour — protects the
    sending domain's reputation as much as cost) and manager-initiated resets,
    which share the *per-recipient* bucket with `/forgot-password` so this cannot
    be used to get around that limit and flood a colleague's inbox.
  - **Supabase's default SMTP is the real production risk here, confirmed by
    hitting it.** It allows a few messages an hour; the second invite in a test
    run failed with `over_email_send_rate_limit`. Handled with a named, actionable
    message rather than "Something went wrong", and no orphan is left — Supabase
    refuses before creating anything. README step 5 (a real SMTP provider) moves
    from "should" to "must" now that invitations are the only way to onboard.
  - **`scripts/check-employee-management.ts` — 36 checks, all pass**, at three
    layers that fail independently: the policies and triggers via `withRLS()` as
    five identities; the invite path via the admin API; and the pages plus the
    real login action over HTTP. Controls throughout, because most assertions
    here are "sees nothing" and a broken fixture looks identical: an employee
    still sees their own row, still reaches `/dashboard`, a manager can still
    edit their own phone (so the self-edit trigger is not just rejecting
    everything), and a legitimate invite is created (so the two refusals are not
    a broken `createUser`).
  - **Verified in the browser as the test manager**, which is where both bugs
    above came from: the per-row menu offers the right items per status and
    **only View + password reset on your own row**; removing someone with active
    work is refused with the exact count; suspend really bans at Supabase and
    blocks sign-in; the invite dialog is a true modal (`:modal`) offering only
    the manager's own division out of three; duplicate email is caught by name;
    a SQL-injection-shaped `sort` param falls back safely; and another division's
    id in the filter returns 0 rows — RLS narrows, never widens.
  - **Regressions:** `check-rls-multi-user`, `check-trash`,
    `check-employee-assignments`, `check-workload-drilldown`,
    `check-assignment-schedule`, `check-auth-flow`, `check-rate-limits`,
    `check-due-dates` (both zones) and `check-json-timestamps` all pass;
    `next build` compiles and type-checks clean; no console errors. The only
    server error in the log is the rate limit I triggered on purpose, logged in
    full while the manager saw one sentence.
  - **Worth recording about the tooling:** `document.documentElement.scrollWidth`
    is *not* a valid horizontal-overflow test — it unions descendant scroll
    containers and reported 889 on a 375px viewport that could not actually
    scroll. `body.scrollWidth` and attempting `window.scrollTo` are the truth.
    Earlier entries in this log used the unreliable measure.
  - **Not done:** no in-app editing of a person's name/role/division after
    invitation (deliberate — role and division are the two fields that decide
    access, and changing them is a decision with more consequences than a text
    edit); no audit trail of who suspended whom beyond the structured logs; no
    bulk actions; supervisors and managers still have identical permissions.
- [x] Emailed links never worked — fixed (2026-08-04)
  Reported from real use: an invitation was sent to a real address, the email
  arrived, "Accept invitation" was clicked, and it landed on **"That link has
  expired or has already been used."** for a link about ninety seconds old.

  - **Cause, traced rather than guessed.** `admin.generateLink()` mints the exact
    URL the email carries, so following it with `redirect: "manual"` shows what
    Supabase actually does. It points at Supabase's own `/auth/v1/verify`, which
    verifies the token **itself** and then 303s to our `redirect_to` with the
    session in the URL **fragment**:
    `…/auth/confirm#access_token=…&refresh_token=…&type=invite` — query string
    **empty**. A fragment is never transmitted to the server, so `/auth/confirm`
    (a route handler) saw no `token_hash` and no `code`, concluded the link had
    no token, and redirected to `/forgot-password?error=expired`.
  - **This was never an invite bug.** The same trace on a `recovery` link lands
    identically, so **password reset has been broken since it was built** in the
    launch-hardening pass. That entry said the flow "cannot be verified locally —
    it depends on an email actually arriving", and it was then never verified at
    all. The employee invite is simply the first thing that made somebody click a
    real link. Two features, one latent defect, unnoticed for a week.
  - **The comment in `/auth/confirm` predicted the shape of this and still got it
    wrong**: it said "two shapes arrive here because Supabase's link format
    depends on how the project is configured, and a flow that silently works for
    only one of them is worse than one that works for neither" — then handled
    `token_hash` and `code`, and missed the *default*, which is neither.
  - **Fix: `src/app/auth/callback/page.tsx`**, a client page, because only the
    browser can read a fragment. It handles all three shapes — fragment tokens
    (implicit, the default), `?code` (PKCE), `?token_hash&type` (customised
    templates) — so a dashboard setting changing under us cannot break it again.
    The @supabase/ssr browser client writes the same cookies the server reads, so
    once `setSession` resolves the rest of the app is signed in normally.
    It strips the fragment with `history.replaceState` before navigating, since
    those are live credentials and would otherwise sit in browser history.
    Added to the proxy's `PUBLIC_PATHS` — a visitor arriving from their inbox has
    no session by definition.
  - `safeInternalPath()` moved to `src/lib/safe-path.ts` and re-exported from
    `site-url.ts`: the callback needs it in the browser, and `site-url.ts`
    imports `next/headers`, which cannot cross into a Client Component. One copy
    of the logic, two consumers.
  - **Verified end to end, not just at the redirect.** A real Supabase invite
    link was driven in the browser: session established, fragment cleared, landed
    on `/reset-password?welcome=1` with the right email, password set, signed in,
    and the profile flipped `invited → active` with `last_login_at` stamped.
  - **Regression check added to `scripts/check-auth-flow.ts`** — and it is the
    check whose absence let this ship. Everything there tested *our* routes with
    parameters *we* chose; nothing tested what Supabase actually sends. It now
    mints real invite and recovery links, follows them, asserts they land on a
    route that runs in the browser, and records which flow the project is on
    (currently: tokens in the fragment). Plus a source assertion that no
    `redirectTo` still points at `/auth/confirm`, because the link-minting checks
    supply their own `redirectTo` and would pass even if the app did not.
    **Proven to fail when the bug is reintroduced**: pointing `/forgot-password`
    back at `/auth/confirm` turns two checks red and names the file, and reverting
    turns them green.
  - **Deployment consequence, and it is a real one:** the Supabase redirect
    allow-list must now contain `https://<domain>/auth/callback`. README §4
    updated with the reason, not just the value. `/auth/confirm` is left in place
    and still works for `token_hash`/`code`, so invitations already sitting in an
    inbox are not broken by the change.
  - **Dev-only artifact worth knowing:** on the very first load the page can sit
    on "Signing you in" if Turbopack Fast Refresh remounts mid-flight, because
    the once-only guard has already fired. A clean load works, and there is no
    Fast Refresh in production. The guard stays — it stops React's double-invoked
    effect consuming a single-use token twice, which would report a failure for a
    link that was fine.
