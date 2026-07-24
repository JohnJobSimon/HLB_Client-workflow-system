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
- [ ] Stage 1: Foundation
- [ ] Stage 2: Core Workflow
- [ ] Stage 3: Management View & Hardening