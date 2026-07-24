# Client Workflow & Progress Tracking System — Project Brief

## 1. Project Overview

**What it is:** An internal web application for the firm that replaces the current Excel-based tracking sheet. It gives anyone in the firm — not just the employee assigned to a client — an immediate, accurate answer to "what's the status of Client X's work right now?"

**Problem it solves:** Today, if a client calls and their assigned employee is out, the firm has no reliable way to check progress, outstanding documents, or deadlines. Status lives in one person's head, an Excel row, or a WhatsApp thread. This system centralizes that information so it's always current and visible to the right people.

**Who uses it:**
- **Employees** — see and update only the clients/assignments they're personally responsible for
- **Supervisors / Managers** — see all clients and workload across their division(s), can create clients and assignments, approve new client onboarding
- **(Optional later)** Administrator role for user management

**Where it runs:** Browser-based, accessible from the office or remotely (home, on the move), on desktop or mobile.

**Scale:** ~15–20 users. No caching layer or load balancer needed at this scale — kept out of scope deliberately.

---

## 2. What the System Will Do

For every client, the system tracks:

- **Assigned employee** (exactly one per client/service — not shared)
- **Service type** (Accounting, VAT, Corporate Tax, ESR, Company Formation, etc.)
- **Workflow stage** — e.g. for Accounting: Data Entry → Review → MIS. Stages differ by service and are defined per service type.
- **Document status** — for each required document: Missing / Requested / Received / Under Review
- **Deadlines** — VAT due date, CT due date, etc., each with a priority flag (urgent / normal)
- **Progress percentage** — calculated automatically as (completed stages ÷ total stages). Never entered manually.
- **Onboarding approval** — new clients require manager sign-off before work begins; this is the only approval gate in the workflow.

Dashboards:
- **Employee dashboard:** my assignments, pending stages, due dates, priority
- **Manager/Supervisor dashboard:** all clients in their division(s), overdue items, missing documents, workload per employee

---

## 3. Technology Stack

| Layer | Choice | Reason |
|---|---|---|
| Frontend + Backend | **Next.js (App Router, TypeScript)** | Single codebase for UI and API — no separate frontend/backend to coordinate |
| Styling | **Tailwind CSS** | Fast to build, responsive by default — solves the "usable on mobile/remote" requirement without extra work |
| Database | **PostgreSQL via Supabase** | Managed, backed up automatically, supports Row-Level Security |
| Authentication | **Supabase Auth** | Handles login/sessions and roles — no need to hand-build JWT/bcrypt |
| Access control | **Postgres Row-Level Security (RLS)** | Enforces "employees see only their own clients, managers see their division" at the database level — safer than relying on app-code checks everywhere |
| File storage | **Supabase Storage** | For uploaded client documents |
| ORM | **Prisma** (or Drizzle) | Type-safe database queries |
| Deployment | **Vercel** (app) + **Supabase** (database/auth/storage) | Two managed services, no servers to maintain |
| Validation | **Zod** | Server-side validation on every form submission |
| Caching / Load balancing | **None** | Not needed at 20 users — deliberately excluded to keep the build simple and reduce failure points |

---

## 4. Data Model (Simplified)

- **users** — id, name, email, role (employee / supervisor / manager), division_id
- **divisions** — id, name
- **clients** — id, name, division_id, TRN, contact info, status, onboarding_approved
- **services** — catalog of service types (Accounting, VAT, CT, ESR, Company Formation, etc.)
- **assignments** — id, client_id, service_id, employee_id, due_date, priority, status
- **stages** — id, assignment_id, name, order, status (pending / in_progress / completed), completed_at — auto-generated from a fixed stage list per service type when an assignment is created
- **documents** — id, assignment_id, name, status (missing / requested / received / under review), file_url

---

## 5. Build Stages (2–3 Day Plan)

**Stage 1 — Foundation**
- Set up Next.js + Supabase project
- Define database schema and run migrations
- Set up Supabase Auth with roles
- Write RLS policies (employee → own assignments only; manager/supervisor → division-wide)
- Build basic client CRUD (add/edit/view/search)

**Stage 2 — Core Workflow**
- Assignment creation, auto-generating stages from the service's fixed template
- Stage status updates (mark in progress / completed)
- Document tracking UI, including upload to Supabase Storage
- Automatic progress % calculation
- Employee dashboard

**Stage 3 — Management View & Hardening**
- Manager/supervisor dashboard: overdue items, missing documents, workload per employee
- Priority/urgency surfaced clearly across views
- Server-side input validation (Zod) on all forms
- Basic error handling and logging
- Deploy to Vercel, smoke-test with real client records

---

## 6.Out of Scope

- Configurable/editable workflow templates (stages are hardcoded per service to start; can be made editable later once more service stage lists are confirmed)
- In-app messaging / communication history log
- Notification system
- Caching layer, load balancer, multi-region deployment
- We are not replacing the firm's accounting software (QuickBooks/Zoho/Tally) — this system tracks operational workflow only
