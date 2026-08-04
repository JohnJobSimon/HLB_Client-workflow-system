# Client Workflow & Progress Tracking System — Handover Documentation

This document is for HLB to take the system from "code in a repository" to
"tool the firm uses every day." It covers three things: how the system
actually works, what each role can and cannot do, and the concrete steps to
bring it live.

Two other files in this repo are worth knowing about and are not duplicated
here:
- [`README.md`](README.md) — the technical deploy/runbook (env vars, exact
  commands, rollback procedure). This document points to it rather than
  repeating it.
- [`CLAUDE.md`](CLAUDE.md) — a detailed, dated build log of every decision,
  bug found, and trade-off made. Useful if a future developer asks "why is it
  built this way," not needed to operate the system day to day.

---

## 1. What the system does, and how the pieces connect

### 1.1 The problem it replaces

Previously, the status of a client's work — which stage it's at, which
documents are missing, when it's due — lived in an Excel sheet and in
individual employees' heads. If the assigned employee was unavailable, nobody
else had a reliable answer. This system centralizes that into one shared,
always-current view, permissioned so each person sees what they should and
nothing more.

### 1.2 The core objects, and how they relate

Everything in the system is built from six kinds of records:

```
Division
  └─ Users (employees, supervisors, managers — one division each)
  └─ Clients (one division each)
       └─ Assignments (one client + one service + one employee)
            └─ Stages (auto-generated checklist, from the service's template)
            └─ Documents (tracked paperwork, with optional uploaded file)
```

- **Division** — the firm's organizational unit (e.g. a branch or department).
  Every user and every client belongs to exactly one division. This is the
  main boundary that determines who can see what.
- **User** — an employee, supervisor, or manager. Created only via an emailed
  invite (there is no public sign-up page — see §3.1).
- **Client** — a company or individual the firm does work for. Has a name,
  TRN (tax registration number), contact details, and an **onboarding
  approval** flag. A new client cannot have work created against them until a
  manager or supervisor approves onboarding — this is the one approval gate
  in the whole workflow.
- **Service** — the catalog of 21 things the firm offers (8 Accounting, 5 Tax
  Consultancy, 8 Business Consultancy — see §1.4). Each service has a fixed,
  ordered list of stages (e.g. Accounting & Bookkeeping is Data Entry →
  Review → MIS).
- **Assignment** — "employee X is doing service Y for client Z." This is the
  unit of work. It carries a due date, a priority (normal/urgent), and a
  status (active / on hold / completed). Creating an assignment automatically
  generates its Stages from the service's template — nobody types out a
  checklist by hand.
- **Stage** — one step in an assignment's checklist (pending → in progress →
  completed). Progress % is never entered manually — it is always calculated
  live as `completed stages ÷ total stages`, so it can't drift out of sync
  with reality.
- **Document** — a required piece of paperwork for an assignment (missing →
  requested → received → under review), optionally with an uploaded file
  attached.

### 1.3 How a piece of work flows through the system

1. A manager creates a **client** (or an employee does, subject to the same
   rule below) and fills in their details. The client starts **not
   onboarded**.
2. A manager or supervisor reviews and **approves onboarding**. Until this
   happens, no assignment can be created for that client.
3. Someone creates an **assignment**: picks the client, the service, who it's
   assigned to, a due date, and a priority. The moment it's created, its
   **stages** are generated automatically from that service's fixed template
   — e.g. picking "Accounting & Bookkeeping" instantly produces three stage
   rows: Data Entry, Review, MIS, all "pending."
4. As work happens, the assigned employee (or a manager/supervisor) marks
   stages **in progress** / **completed**, and tracks required **documents**
   through missing → requested → received → under review, optionally
   uploading the actual file.
5. Progress %, due-date urgency (overdue / due soon / scheduled), and
   priority are shown consistently everywhere the assignment appears — the
   employee's dashboard, the client page, the assignment page, and the
   management view.
6. A manager/supervisor can adjust the due date or priority later without
   touching anything else. The client, service, and assigned employee cannot
   be changed after creation — changing who's doing the work is treated as
   "delete this assignment and create a new one" (see the Trash, next).
7. If a client or assignment is no longer needed, it's moved to a **trash**
   view (soft delete) rather than deleted outright, and can be restored or
   permanently purged from there by a manager/supervisor.

### 1.4 The service catalog

21 services across three categories, each with its own fixed stage
checklist, seeded into the database and shown as a grouped dropdown when
creating an assignment:

- **Accounting** (8 services) — including Accounting & Bookkeeping (the one
  confirmed/finalized stage list: Data Entry → Review → MIS), VAT, etc.
- **Tax Consultancy** (5 services)
- **Business Consultancy** (8 services) — including Company Formation,
  Liquidation/De-registration, etc.

**Important for the firm to know:** only the Accounting & Bookkeeping stage
list has been confirmed as correct. The other 20 services' stage lists are
drafts and were never reviewed by anyone at the firm — they should be
checked against how the firm actually works before real client data is
tracked against them. (Full list and exact stage names are in
`prisma/seed.ts`.)

### 1.5 Where data actually lives

- **Postgres (via Supabase)** holds every table above — clients, assignments,
  stages, documents, users, everything. Supabase also backs it up
  automatically.
- **Supabase Storage** holds the actual uploaded document files (PDFs, scans,
  spreadsheets), in a private bucket. The database only stores a pointer to
  where the file lives; the app hands out a temporary (60-second) signed link
  each time someone clicks download, rather than the file being a permanent
  public URL.
- **Supabase Auth** holds login credentials (email + password) and sessions.
  It is entirely separate from the `users` table in Postgres — the Postgres
  `users` row is a profile (name, role, division) that's automatically kept
  in sync with the Auth account by a database trigger.

### 1.6 Who can see what — enforced at the database, not just the screen

The single most important design decision in this system: access control is
enforced by **PostgreSQL Row-Level Security (RLS) policies**, not by checks
scattered through the application's screens. In practice this means: even if
a page had a bug and forgot to check permissions, the database itself would
still refuse to hand back another division's data. The rule, in one
sentence, is:

> An employee sees their own assigned work, plus every onboarded client in
> their division. A manager or supervisor sees and can act on everything in
> their division.

§2 below spells out exactly what that means screen by screen.

---

## 2. Technology used, and what each piece is for

| Technology | Role in this system |
|---|---|
| **Next.js** (App Router, TypeScript) | The whole application — both the pages you see and the server-side logic that reads/writes the database, in one codebase. TypeScript catches a whole class of bugs (wrong types, typos in field names) before the code ever runs. |
| **Tailwind CSS** | Styling. Produces a responsive layout that works on desktop and mobile without extra work, per the original requirement that the tool be usable remotely. |
| **PostgreSQL, hosted on Supabase** | The database. Supabase is a managed hosting service for Postgres — it handles backups, connection pooling, and infrastructure so nobody has to run a database server by hand. |
| **Supabase Auth** | Login, sessions, and password reset. Handles the security-sensitive parts of authentication (password hashing, session tokens) so the app never has to build or store that itself. |
| **Postgres Row-Level Security (RLS)** | The access-control layer described in §1.6 — the real boundary between "employee" and "manager" and between divisions. This is a feature of Postgres itself, configured with SQL policies (in `prisma/migrations/`), not a library. |
| **Supabase Storage** | File storage for uploaded documents, kept in a private bucket with its own RLS policies mirroring the database ones. |
| **Prisma** | The ORM (a layer that lets the application talk to Postgres using TypeScript instead of hand-written SQL for most operations) and the tool that manages database schema changes (**migrations** — versioned, ordered SQL files that build up the database structure over time, in `prisma/migrations/`). |
| **Zod** | Validates every piece of data submitted through a form or API call, on the server, before it touches the database — so a malicious or malformed request (not just a mistyped browser form) can't get through. |
| **Vercel** | Hosting for the Next.js application itself. Deploys automatically from the git repository, and every previous deployment is kept so rolling back is a single click. |

**How they fit together, end to end:** a user's browser talks only to
Vercel (which serves the Next.js app). The Next.js server talks to Supabase
for three separate things — Auth (is this a valid logged-in session?),
Postgres (the actual data, gated by RLS), and Storage (uploaded files, gated
by its own RLS). The browser never talks to Supabase directly except through
short-lived signed links for file downloads. Nothing else is in the stack —
deliberately no caching layer, no separate backend server, no load balancer,
because the tool is built for ~15-20 users and that infrastructure would add
failure points without solving a real problem at this scale.

---

## 3. What each role can do

There are three roles: **employee**, **supervisor**, and **manager**.
Supervisor and manager have identical permissions everywhere in the current
system — the distinction exists in the data model for the firm's own
org-chart clarity but the app does not currently treat them differently. For
the rest of this section, "manager" means "manager or supervisor."

### 3.1 Getting an account

Nobody can sign themselves up. A manager or supervisor invites people from
the **Employees page inside the app** (`/employees` → "Invite employee"),
entering the person's name, email, role, an optional phone number, and the
division — which is fixed to the inviter's own. Supabase emails them an
invitation, they set their own password, and they can then sign in. Their
account shows as **Invited** until they sign in for the first time, at which
point it becomes **Active** automatically.

No one needs to open the Supabase dashboard for day-to-day staff changes.
The dashboard is still where the *first* manager account has to be created,
because there is nobody in the system to send that first invitation (§4.4).

### 3.2 What every signed-in user can do (both roles)

- Sign in / sign out.
- Reset a forgotten password via "Forgot your password?" on the login page
  (emailed link, no admin needed).
- See their own dashboard (`/dashboard`): their own open assignments,
  sorted by priority then due date, with the next pending stage shown
  inline.
- View any onboarded client in their own division, including clients they
  are not personally assigned to (`/clients`, client detail page) —
  everyone in a division can see the division's client list and basic
  details (name, TRN, contacts). What they can *do* to a given client's
  work is still gated by whether they're the assignee or a manager (below).

### 3.3 Employee — what they can and cannot do

**Can:**
- View any assignment, stage, document, and note **they are personally
  assigned to**.
- Update the status of stages on their own assignments (pending → in
  progress → completed).
- Add/update required documents and upload files on their own assignments.
- Read and write the free-text notes field on their own assignments.
- **Create a new assignment for themselves** on any client in their own
  division that is already onboarded. They cannot assign it to anyone
  else — the employee field is fixed to themselves when they create it.
  There is no approval step; it's active immediately, the same as a
  manager-created one.
- Change the due date and priority on their own assignments.

**Cannot:**
- See or act on another employee's assignments, stages, or documents — even
  within the same division. (They *can* see the client the work is for, if
  that client is onboarded, but not the work itself.)
- Create or edit a client, or approve a client's onboarding.
- Create an assignment on a client that hasn't completed onboarding.
- Create an assignment and assign it to a colleague.
- Change the client, service, or assigned employee on an existing
  assignment.
- Move anything to the trash, restore anything from the trash, or
  permanently delete anything. (Attempting to is refused by the database
  itself, not just hidden in the UI.)
- See the `/management` division overview or `/trash` pages — both give a
  clean "not found," not an error, if an employee navigates there directly.
- See another division's clients, assignments, or people at all.

### 3.4 Manager / Supervisor — what they can additionally do

Everything an employee can do, plus, across their **entire division** (not
just their own assignments):

- View every client, assignment, stage, document, and note in the division.
- Create, edit, and view full details of any client.
- **Approve client onboarding** — the one gate before any assignment can be
  created for a new client.
- Create an assignment for **any employee** in the division (full dropdown,
  not locked to themselves), on any client — including one still pending
  onboarding, with an on-screen warning (this is deliberate: a manager can
  prepare work ahead of approval).
- Change the due date and priority on any assignment in the division.
- See the **Management view** (`/management`): headline counts (active
  assignments, overdue, urgent, documents outstanding, completed), a list of
  overdue work, a list of outstanding documents, and a workload table — one
  row per employee, with open-assignment counts.
- Manage staff accounts from the **Employees page** (`/employees`): search,
  filter by division/role/status, sort by name or date joined, and see each
  person's status, when they were invited, when they last signed in, and how
  much active work they hold. From the per-row Actions menu they can invite,
  resend an invitation, send a password reset, suspend, reactivate, and
  remove — all without touching the Supabase dashboard. See §3.6.
- Click any employee in the workload table to **drill down** into that
  person's full open-assignment list — the same view that employee sees on
  their own dashboard.
- Move any client or assignment to the **trash** (soft delete), restore it,
  or **permanently purge** it (a real, unrecoverable delete, behind a
  confirmation — this also deletes any uploaded files that assignment had).
  Purging is the only destructive operation in the entire application.

**Cannot:**
- See another division's data. Managers are scoped to their own division
  exactly like employees are — there is no firm-wide "super admin" role in
  the current system (see §5, "not built").

### 3.6 Employee accounts: the three states

Every account is in exactly one of three states, shown as a coloured badge on
the Employees page:

| Status | Meaning | Can they sign in? |
|---|---|---|
| **Invited** | The invitation email has been sent; they have not signed in yet | Only via the invitation link, to set a password |
| **Active** | They have signed in at least once | Yes |
| **Suspended** | A manager has suspended the account | No — they see "This account has been suspended. Please contact your manager." |

Things worth knowing about how these behave:

- **Invited → Active happens by itself** on the first successful sign-in.
  Nobody marks it, and there is no approval step.
- **Suspending signs them out.** The account is blocked at Supabase
  immediately, and any page they have open bounces them to the sign-in screen.
  On rare occasions a page already loading may take up to a minute to notice —
  they cannot sign in again either way.
- **Reactivating puts them back where they were.** Someone who had never
  finished setting up returns to Invited (so the invitation can be resent);
  everyone else returns to Active.
- **Removing an employee is refused while they still hold active work**, and
  the message says how many assignments to reassign first. This is deliberate:
  it stops work quietly losing its owner.
- **Removal keeps their history.** The account is disabled and disappears from
  every list, but the record of work they completed stays attached to them —
  necessary for an accounting firm, and the reason removal is not a hard
  delete. Inviting the same email address again restores the same person
  rather than creating a duplicate.
- **Nobody can suspend, remove, or change the role of their own account** —
  including managers. This is enforced by the database, not just hidden in the
  interface.
- **A manager can only ever act within their own division.** They cannot see,
  invite into, or modify an account in another division.

### 3.7 A quick reference table

| Action | Employee | Manager/Supervisor |
|---|---|---|
| Invite / suspend / reactivate / remove employees | No | Yes (own division) |
| See the Employees page | No | Yes |
| Change anyone's role or division | No | No (nobody can, including their own) |
| View clients in own division | Yes | Yes |
| Create / edit a client | No | Yes |
| Approve client onboarding | No | Yes |
| View own assignments | Yes | Yes |
| View colleagues' assignments (same division) | No | Yes |
| Create assignment for self | Yes (onboarded clients only) | Yes |
| Create assignment for someone else | No | Yes |
| Update stage status, documents, notes | Own assignments only | Any in division |
| Change assignment due date / priority | Own assignments only | Any in division |
| Change assignment's client/service/employee | No (nobody can — see §3.4) | No |
| See Management view (division overview, workload) | No | Yes |
| Move to trash / restore / permanently delete | No | Yes |
| View/act on another division | No | No |

---

## 4. How to bring this live — what HLB needs to do from here

This section is the sequence of actions, at a level someone who hasn't seen
the code can follow. Exact commands and env-var tables are in
[`README.md`](README.md) — this is the "what and why," that file is the
"type this."

### 4.1 Decide who owns the infrastructure

Two accounts need to exist and be controlled by someone at HLB, not left on
the developer's personal account:
- A **Supabase** account/project (database, auth, file storage).
- A **Vercel** account (hosts the running application).

Both have generous free tiers that likely cover 15-20 users comfortably, but
that's HLB's call to size and budget for, including who holds the billing
relationship.

### 4.2 Get the code

The repository is handed over as-is (git history included). Whoever will
maintain it should clone it, following the "Running locally" section of
`README.md` to get a copy running on their own machine first, before
touching the live deployment.

### 4.3 Set up the database and storage (Supabase)

1. Create the Supabase project.
2. Run the database migrations against it — this builds every table and
   every access-control rule from scratch (`README.md`, "Run the
   migrations").
3. Confirm the private document-storage bucket exists (it's created by one
   of the migrations, not a manual step).

### 4.4 Create the first real accounts

There's no self-signup by design (see §3.1). Someone needs to:
1. Create at least one **manager** account via the Supabase dashboard
   (Authentication → Users → Invite), with `name`, `role: manager` and
   `division_id` filled in as user metadata. This one has to be done in the
   dashboard because there is nobody in the system yet to send an invitation.
2. **Everyone else is invited from inside the app**, by that manager, on the
   Employees page. No further dashboard access is needed for staff changes.

Note that a manager can only invite into their own division, so the firm
needs one initial manager per division.

### 4.5 Connect a real email provider — before inviting real people

Out of the box, Supabase sends invite/reset emails from its own shared
address at a few messages an hour — fine for testing, not for actually
running the firm. Before inviting real staff, connect a proper email
provider (e.g. Resend, Postmark, SES) under Supabase's email settings, using
the firm's own domain, and publish the SPF/DKIM/DMARC records so the emails
don't land in spam. `README.md` §5 has the exact steps. Send yourself one
test invite and one test password reset afterward to confirm they arrive.

### 4.6 Deploy the app (Vercel)

1. Connect the Vercel project to this repository.
2. Set the required environment variables (the exact list and values are in
   `README.md`'s deploy checklist) — these tell the deployed app which
   Supabase project to talk to and provide the security keys for this
   deployment. **One of them, `SUPABASE_SERVICE_ROLE_KEY`, is what lets the
   Employees page create and disable accounts.** It is the most powerful
   credential in the project — it bypasses every access-control rule — so it
   goes in Vercel's encrypted environment variables and nowhere else. Without
   it the app runs fine but the Employees page becomes read-only and says so.
3. Deploy. Vercel builds and serves the app automatically from then on;
   every future `git push` to the main branch redeploys it, and every past
   deployment stays available for instant rollback if something goes wrong.
4. Add the live URL to Supabase's allowed-redirects list (`README.md` §4) —
   without this, invite and password-reset links won't work.

### 4.7 Verify it for real before anyone relies on it

Sign in on the live URL as the first manager account and walk through the
whole flow once: create a test client, approve its onboarding, create an
assignment, move a stage along, upload and download a document, check the
Management view shows it, then delete the test client via the trash. Also
walk the "forgot password" flow end to end, since it's the one thing that
can't be fully tested before a real deployment exists (it needs an email to
actually arrive). Steps are detailed in `README.md` §4.

### 4.8 Clean up before real client data goes in

The repository currently contains three test accounts and one test client
used to verify the access-control rules during development. Delete them
(one script, one command, documented in `README.md`, "Before the firm's real
data goes in") before anyone starts entering real clients — otherwise
they'll sit in the client list and workload counts alongside real work.

### 4.9 Review the service catalog with whoever runs operations

As flagged in §1.4, only one of the 21 services' stage checklists has been
confirmed correct. Before the firm leans on this for daily tracking, someone
who knows how each service line actually works should read through
`prisma/seed.ts` and confirm (or correct) the other 20 stage lists. This is
a data change, not a code change — the developer handing this over does not
need to be involved.

### 4.10 Ongoing ownership

Going forward, HLB should have someone (in-house or a retained developer)
who can:
- Apply future database migrations before deploying new code that needs
  them (this is a manual step, not automatic — `README.md` explains why).
- Invite/offboard staff via the Supabase dashboard.
- Check Vercel's runtime logs occasionally for errors (they're written as
  single searchable log lines).
- Own the decision of when/whether to rotate the security keys, and know
  the rollback procedure (`README.md`, "Rolling back") if a deployment ever
  needs to be undone.

---

## 5. What this system deliberately does not do (yet)

Worth knowing going in, so it isn't mistaken for a gap discovered later:

- **No notifications.** Nobody is emailed or alerted when something becomes
  overdue, when a document is requested, or when an employee creates their
  own assignment — the Management view and dashboards are pull, not push.
- **No editable workflow templates.** Stage checklists per service are fixed
  in the database seed data; changing them today means a developer editing
  `prisma/seed.ts`, not a settings screen.
- **No audit history.** The system shows current state, not who changed
  what and when (e.g. no log of who edited a due date, beyond the note
  timestamp on the assignment notes field itself).
- **No integration with the firm's accounting software** (QuickBooks/
  Zoho/Tally, etc.) — this tracks operational workflow only, not financial
  records.
- **No distinct supervisor-vs-manager permissions** — see §3, they behave
  identically today.

None of these were oversights — they were explicitly scoped out to keep a
15-20 user internal tool simple, per the original project brief
(`client-workflow-system-brief.md`, §6). They're listed here so the firm can
decide, with real usage experience, which (if any) are worth building next.
