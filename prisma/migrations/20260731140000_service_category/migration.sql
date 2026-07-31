-- A category on each service, so the catalog can be grouped in the UI.
--
-- Why this needs a migration at all: expanding the catalog from 1 service to 20
-- is pure data and belongs in prisma/seed.ts, which is where it is. The column
-- is the one part that is not — `category` is a new column on `services`, and a
-- seed script cannot write a column that does not exist.
--
-- Grouping only. The category carries no access rule and no workflow
-- behaviour: an assignment's stages still come from that service's
-- stage_templates rows, generated at creation time, exactly as before.
--
-- Rollback rule (README, "Rolling back"): the column is NOT NULL with a
-- default and nothing is dropped or renamed, so the previous deployment —
-- which neither selects nor writes it — keeps running against a database that
-- has it, and promoting an older Vercel build needs no database change. The
-- default also backfills the one row that exists today (Accounting), which is
-- in that category anyway.
--
-- No new RLS policy and no new grants. `services` is catalog data readable by
-- any authenticated user under services_select_authenticated (20260724101500),
-- and 20260724102000 granted on the *table*, which covers columns added later.

-- CreateEnum
CREATE TYPE "ServiceCategory" AS ENUM ('accounting', 'tax_consultancy', 'business_consultancy');

-- AlterTable
ALTER TABLE "services" ADD COLUMN "category" "ServiceCategory" NOT NULL DEFAULT 'accounting';
