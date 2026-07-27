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

Environment variables (`.env` for Prisma, `.env.local` for the app):

| Variable | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | Prisma | Supabase pooled connection string |
| `DIRECT_URL` | Prisma migrations | Supabase direct connection string |
| `NEXT_PUBLIC_SUPABASE_URL` | app | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | app | Publishable anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | seed scripts only | Never referenced by app code |
| `AUTH_FORWARD_SECRET` | proxy + `src/lib/current-user.ts` | Any 32-byte random value. Signs the user id the proxy forwards to the page so it cannot be forged. Unset = correct but slower (full Auth check every render) |

There is no self-signup. Accounts are created in Supabase Auth with `name`,
`role` and `division_id` in the user metadata; a trigger on `auth.users` copies
them into `public.users`.

## Deploying to Vercel

1. Import the GitHub repository in Vercel.
2. Set the environment variables above on the Vercel project (Production and
   Preview). `SUPABASE_SERVICE_ROLE_KEY` is not needed at runtime — leave it
   out of Vercel entirely.
3. **Set the Vercel region to the one the Supabase project lives in**
   (`ap-south-1` → Vercel `bom1`). Every page render makes two network hops,
   one to Supabase Auth and one to Postgres; co-locating them is worth more
   than any application-level optimisation.
4. Run `npx prisma migrate deploy` against the production database — the build
   does not run migrations.
5. Add the deployment URL to Supabase → Authentication → URL Configuration.

Errors are logged as single-line JSON via
[`src/lib/logger.ts`](src/lib/logger.ts) and Next's `onRequestError` hook, so
they are searchable in Vercel's runtime logs. The reference shown on an error
page is Next's error digest and appears in that same log line.
