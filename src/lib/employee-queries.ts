// Reads for the employee management page.
//
// Separate file from queries.ts only because that file is about client work
// (assignments, stages, documents) and this is about the people; nothing
// technical distinguishes them. Same rules apply: one statement per page, run
// inside withRLS/withAuth so the policies decide what comes back.
//
// The division scoping is worth being explicit about, because it is *absent*
// from the SQL on purpose. `users_select_division_for_managers` already limits
// a manager to their own division and `users_select_self` to their own row, so
// a signed-in employee running this exact query gets one row — their own — and
// a manager gets their division. Repeating "and division_id = mine" here would
// put a second copy of that rule in a place it could drift from the policy.
// The page's canManage() gate is a UX decision (employees get a 404 rather than
// a page listing only themselves), not the access rule.
//
// The optional division filter below is therefore a *narrowing* of what RLS
// already allows, never a widening: passing another division's id returns
// nothing, because the policy still applies underneath.
import { Prisma } from "../../generated/prisma/client";
import type { EmployeeFilters } from "@/lib/validation/employee";

export interface EmployeeRow {
  id: string;
  name: string;
  email: string;
  role: "employee" | "supervisor" | "manager";
  status: "invited" | "active" | "suspended";
  phone: string | null;
  divisionId: string;
  divisionName: string;
  invitedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date;
  invitedByName: string | null;
  activeAssignments: number;
}

// Timestamps are pinned to UTC for the same reason every json_agg in queries.ts
// is: a `timestamp` column with no zone renders as "2026-08-04T00:00:00" with no
// offset, which the driver would otherwise hand back parsed as server-local.
// These come back as real columns rather than JSON, so the driver maps them
// itself — but `at time zone 'UTC'` costs nothing and keeps the two files
// answering the same way.
export async function findEmployees(
  tx: Prisma.TransactionClient,
  filters: EmployeeFilters,
): Promise<EmployeeRow[]> {
  const search = filters.q ? `%${filters.q}%` : null;

  // Sorting is built from a validated enum, never from raw input: these are
  // interpolated as SQL, not bound as parameters, so the enum in
  // employeeFiltersSchema is what stands between this and an injection. Both
  // values are checked again here so the guarantee is visible at the point of
  // use rather than one file away.
  const column = filters.sort === "joined" ? Prisma.sql`u."createdAt"` : Prisma.sql`lower(u.name)`;
  const direction = filters.direction === "desc" ? Prisma.sql`DESC` : Prisma.sql`ASC`;

  return tx.$queryRaw<EmployeeRow[]>`
    SELECT
      u.id,
      u.name,
      u.email,
      u.role::text                          AS role,
      u.status::text                        AS status,
      u.phone,
      u.division_id                         AS "divisionId",
      d.name                                AS "divisionName",
      u.invited_at    AT TIME ZONE 'UTC'    AS "invitedAt",
      u.last_login_at AT TIME ZONE 'UTC'    AS "lastLoginAt",
      u."createdAt"   AT TIME ZONE 'UTC'    AS "createdAt",
      inviter.name                          AS "invitedByName",
      -- Counted the same way the workload table counts "open": not completed,
      -- and not sitting in the trash. This is the number the remove action
      -- refuses on, so the two must agree or the page would explain a refusal
      -- with a figure that disagrees with it.
      (
        SELECT count(*)::int
        FROM public.assignments a
        JOIN public.clients c ON c.id = a.client_id
        WHERE a.employee_id = u.id
          AND a.status <> 'completed'
          AND a.deleted_at IS NULL
          AND c.deleted_at IS NULL
      )                                     AS "activeAssignments"
    FROM public.users u
    JOIN public.divisions d       ON d.id = u.division_id
    LEFT JOIN public.users inviter ON inviter.id = u.invited_by
    WHERE u.deleted_at IS NULL
      AND (${filters.divisionId}::text IS NULL OR u.division_id = ${filters.divisionId})
      AND (${filters.role}::text       IS NULL OR u.role::text   = ${filters.role})
      AND (${filters.status}::text     IS NULL OR u.status::text = ${filters.status})
      AND (
        ${search}::text IS NULL
        OR u.name  ILIKE ${search}
        OR u.email ILIKE ${search}
      )
    ORDER BY ${column} ${direction}`;
}

// One employee, for the detail view. Returns null when the caller may not see
// them — which is the whole permission check: RLS gives a manager their own
// division and nothing else, so a forged id from another division comes back
// empty and the page 404s. No division comparison happens in TypeScript.
export async function findEmployeeById(
  tx: Prisma.TransactionClient,
  employeeId: string,
): Promise<EmployeeRow | null> {
  const rows = await tx.$queryRaw<EmployeeRow[]>`
    SELECT
      u.id,
      u.name,
      u.email,
      u.role::text                          AS role,
      u.status::text                        AS status,
      u.phone,
      u.division_id                         AS "divisionId",
      d.name                                AS "divisionName",
      u.invited_at    AT TIME ZONE 'UTC'    AS "invitedAt",
      u.last_login_at AT TIME ZONE 'UTC'    AS "lastLoginAt",
      u."createdAt"   AT TIME ZONE 'UTC'    AS "createdAt",
      inviter.name                          AS "invitedByName",
      (
        SELECT count(*)::int
        FROM public.assignments a
        JOIN public.clients c ON c.id = a.client_id
        WHERE a.employee_id = u.id
          AND a.status <> 'completed'
          AND a.deleted_at IS NULL
          AND c.deleted_at IS NULL
      )                                     AS "activeAssignments"
    FROM public.users u
    JOIN public.divisions d        ON d.id = u.division_id
    LEFT JOIN public.users inviter ON inviter.id = u.invited_by
    WHERE u.id = ${employeeId}
      AND u.deleted_at IS NULL
    LIMIT 1`;

  return rows[0] ?? null;
}
