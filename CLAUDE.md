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
  - **Known issue, not yet fixed:** the Supabase DB password was committed in
    plaintext in an earlier commit (`prisma/schema.prisma`) and pushed to
    GitHub. Needs rotation and a decision on scrubbing git history — see
    chat for details. Proceeding with Stage 2 was explicitly approved with
    this left outstanding.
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
  - **Still outstanding from Stage 1:** DB password rotation / git history
    scrub not yet done.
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
      authorised queries — it shares one transaction instead of opening a
      second just to load the profile. Profile and auth lookups are wrapped in
      React `cache()` so the layout and page share them.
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
- [ ] Stage 3: Management View & Hardening