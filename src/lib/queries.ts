// Hand-written read queries for the three list/detail views.
//
// Why raw SQL here and Prisma everywhere else: Prisma resolves each relation
// with its own SELECT rather than a join. Against a remote Supabase instance
// (~60ms per round trip) the assignment and client detail pages cost 8
// statements ≈ 1.3s each, and their parallel relation fetches also tripped a
// node-postgres deprecation warning (concurrent queries on one connection).
// Folding each page into a single statement measured 3 statements ≈ 0.4s.
//
// These still run inside withRLS/withAuth, so the "authenticated" role and
// request.jwt.claims are set and every policy applies exactly as it does to
// the Prisma queries — raw SQL is not a way around RLS here.
//
// Writes stay on Prisma: they touch one table at a time, so they were never
// the problem, and the type safety is worth more there.
// Prisma is imported as a value (not just a type) for Prisma.sql, which safely
// composes the shared column fragment below.
import { Prisma } from "../../generated/prisma/client";

export type StageStatus = "pending" | "in_progress" | "completed";
export type DocumentStatus = "missing" | "requested" | "received" | "under_review";
export type Priority = "normal" | "urgent";

export interface AssignmentDetail {
  id: string;
  clientId: string;
  clientName: string;
  serviceName: string;
  employeeName: string;
  priority: Priority;
  dueDate: Date | null;
  notes: string | null;
  // A real Date, unlike the stage/document timestamps below: it is selected as
  // a plain column, not built by json_agg (which renders timestamps as strings).
  notesUpdatedAt: Date | null;
  stages: { id: string; name: string; order: number; status: StageStatus; completedAt: string | null }[];
  documents: { id: string; name: string; status: DocumentStatus; fileUrl: string | null }[];
}

export async function findAssignmentDetail(
  tx: Prisma.TransactionClient,
  assignmentId: string,
): Promise<AssignmentDetail | null> {
  const rows = await tx.$queryRaw<AssignmentDetail[]>`
    SELECT a.id,
           a.client_id AS "clientId",
           a.priority,
           a.due_date  AS "dueDate",
           a.notes,
           a.notes_updated_at AS "notesUpdatedAt",
           c.name      AS "clientName",
           s.name      AS "serviceName",
           e.name      AS "employeeName",
           COALESCE((
             SELECT json_agg(json_build_object(
                      'id', st.id, 'name', st.name, 'order', st."order",
                      'status', st.status,
                      -- at time zone 'UTC' for the same reason as the due date
                      -- in findDivisionOverview: a zone-less string in JSON is
                      -- parsed as server-local and moves the day.
                      'completedAt', st.completed_at at time zone 'UTC'
                    ) ORDER BY st."order")
             FROM public.stages st WHERE st.assignment_id = a.id
           ), '[]'::json) AS stages,
           COALESCE((
             SELECT json_agg(json_build_object(
                      'id', d.id, 'name', d.name, 'status', d.status, 'fileUrl', d.file_url
                    ) ORDER BY d."createdAt")
             FROM public.documents d WHERE d.assignment_id = a.id
           ), '[]'::json) AS documents
    FROM public.assignments a
    JOIN public.clients  c ON c.id = a.client_id
    JOIN public.services s ON s.id = a.service_id
    JOIN public.users    e ON e.id = a.employee_id
    WHERE a.id = ${assignmentId}
      AND a.deleted_at IS NULL
      AND c.deleted_at IS NULL`;

  return rows[0] ?? null;
}

// Assignment summary rows for the client detail page and the dashboard.
// Stage counts are aggregated in SQL so progress % costs no extra query.
export interface AssignmentSummary {
  id: string;
  serviceName: string;
  employeeName: string;
  clientId: string;
  clientName: string;
  priority: Priority;
  dueDate: Date | null;
  totalStages: number;
  completedStages: number;
  nextStageName: string | null;
}

const ASSIGNMENT_SUMMARY_COLUMNS = Prisma.sql`
  a.id,
  a.priority,
  a.due_date AS "dueDate",
  a.client_id AS "clientId",
  c.name AS "clientName",
  s.name AS "serviceName",
  e.name AS "employeeName",
  (SELECT count(*)::int FROM public.stages st WHERE st.assignment_id = a.id) AS "totalStages",
  (SELECT count(*)::int FROM public.stages st
    WHERE st.assignment_id = a.id AND st.status = 'completed') AS "completedStages",
  (SELECT st.name FROM public.stages st
    WHERE st.assignment_id = a.id AND st.status <> 'completed'
    ORDER BY st."order" LIMIT 1) AS "nextStageName"
`;

export async function findAssignmentsForClient(
  tx: Prisma.TransactionClient,
  clientId: string,
): Promise<AssignmentSummary[]> {
  return tx.$queryRaw<AssignmentSummary[]>`
    SELECT ${ASSIGNMENT_SUMMARY_COLUMNS}
    FROM public.assignments a
    JOIN public.clients  c ON c.id = a.client_id
    JOIN public.services s ON s.id = a.service_id
    JOIN public.users    e ON e.id = a.employee_id
    WHERE a.client_id = ${clientId}
      AND a.deleted_at IS NULL
    ORDER BY a."createdAt" DESC`;
}

// Somebody's open assignments. Named for whoever is passed in rather than "my"
// as it was: the dashboard asks for the signed-in user's own, and the workload
// drill-down asks for another employee's. RLS decides whether that is allowed —
// a manager sees their division, an employee passing a colleague's id gets an
// empty list, and neither case needs a second rule here.
export async function findOpenAssignmentsForEmployee(
  tx: Prisma.TransactionClient,
  employeeId: string,
): Promise<AssignmentSummary[]> {
  return tx.$queryRaw<AssignmentSummary[]>`
    SELECT ${ASSIGNMENT_SUMMARY_COLUMNS}
    FROM public.assignments a
    JOIN public.clients  c ON c.id = a.client_id
    JOIN public.services s ON s.id = a.service_id
    JOIN public.users    e ON e.id = a.employee_id
    WHERE a.employee_id = ${employeeId}
      AND a.status <> 'completed'
      -- A trashed client takes its assignments off every list with it, without
      -- each one needing its own deleted_at.
      AND a.deleted_at IS NULL
      AND c.deleted_at IS NULL
    ORDER BY a.priority DESC, a.due_date ASC NULLS LAST`;
}

// ---------------------------------------------------------------------------
// Management view (Stage 3)
// ---------------------------------------------------------------------------
// Everything the manager/supervisor dashboard needs — headline counts, the
// overdue list, outstanding documents and workload per employee — in ONE
// statement. Five separate queries would have been five ~60ms round trips for
// a page that is checked several times a day.
//
// No division filter appears anywhere below: RLS already scopes every one of
// these tables to the caller's division, so adding one in SQL would duplicate
// the rule in a second place where it could drift. An employee who reached this
// page would simply see their own assignments and nobody else's workload.

export interface OverdueAssignment {
  id: string;
  clientId: string;
  clientName: string;
  serviceName: string;
  employeeName: string;
  priority: Priority;
  dueDate: Date;
  totalStages: number;
  completedStages: number;
  nextStageName: string | null;
}

export interface OutstandingDocument {
  id: string;
  name: string;
  status: DocumentStatus;
  assignmentId: string;
  clientName: string;
  serviceName: string;
  employeeName: string;
}

export interface EmployeeWorkload {
  employeeId: string;
  employeeName: string;
  role: string;
  openAssignments: number;
  overdueAssignments: number;
  urgentAssignments: number;
  outstandingDocuments: number;
}

export interface DivisionOverview {
  openAssignments: number;
  overdueAssignments: number;
  urgentAssignments: number;
  outstandingDocumentCount: number;
  clientsAwaitingApproval: number;
  overdue: OverdueAssignment[];
  outstandingDocuments: OutstandingDocument[];
  workload: EmployeeWorkload[];
}

// The lists are capped: the headline tiles carry the true totals, and a manager
// works through a screenful at a time rather than scrolling a 400-row page.
const MANAGEMENT_LIST_LIMIT = 50;

export async function findDivisionOverview(
  tx: Prisma.TransactionClient,
): Promise<DivisionOverview> {
  const rows = await tx.$queryRaw<DivisionOverview[]>`
    WITH open_assignments AS (
      SELECT a.id,
             a.client_id,
             a.employee_id,
             a.priority,
             a.due_date,
             c.name AS client_name,
             s.name AS service_name,
             e.name AS employee_name,
             (a.due_date IS NOT NULL AND a.due_date::date < current_date) AS is_overdue
      FROM public.assignments a
      JOIN public.clients  c ON c.id = a.client_id
      JOIN public.services s ON s.id = a.service_id
      JOIN public.users    e ON e.id = a.employee_id
      WHERE a.status <> 'completed'
        AND a.deleted_at IS NULL
        AND c.deleted_at IS NULL
    ),
    -- "Outstanding" is missing or requested: received and under_review are
    -- documents the firm already holds, so they are not blocking anyone.
    outstanding_docs AS (
      SELECT d.id, d.name, d.status, d.assignment_id, o.employee_id,
             o.client_name, o.service_name, o.employee_name, o.due_date
      FROM public.documents d
      JOIN open_assignments o ON o.id = d.assignment_id
      WHERE d.status IN ('missing', 'requested')
    )
    SELECT
      (SELECT count(*)::int FROM open_assignments) AS "openAssignments",
      (SELECT count(*)::int FROM open_assignments WHERE is_overdue) AS "overdueAssignments",
      (SELECT count(*)::int FROM open_assignments WHERE priority = 'urgent') AS "urgentAssignments",
      (SELECT count(*)::int FROM outstanding_docs) AS "outstandingDocumentCount",
      (SELECT count(*)::int FROM public.clients
        WHERE onboarding_approved = false AND deleted_at IS NULL)
        AS "clientsAwaitingApproval",

      COALESCE((SELECT json_agg(item) FROM (
        SELECT json_build_object(
                 'id', o.id,
                 'clientId', o.client_id,
                 'clientName', o.client_name,
                 'serviceName', o.service_name,
                 'employeeName', o.employee_name,
                 'priority', o.priority,
                 -- AT TIME ZONE 'UTC', not the bare column. See the note above
                 -- the conversion below: without it this JSON carries no offset
                 -- and the due date silently moves.
                 'dueDate', o.due_date at time zone 'UTC',
                 'totalStages',
                   (SELECT count(*)::int FROM public.stages st WHERE st.assignment_id = o.id),
                 'completedStages',
                   (SELECT count(*)::int FROM public.stages st
                     WHERE st.assignment_id = o.id AND st.status = 'completed'),
                 'nextStageName',
                   (SELECT st.name FROM public.stages st
                     WHERE st.assignment_id = o.id AND st.status <> 'completed'
                     ORDER BY st."order" LIMIT 1)
               ) AS item
        FROM open_assignments o
        WHERE o.is_overdue
        ORDER BY o.due_date ASC, o.priority DESC
        LIMIT ${MANAGEMENT_LIST_LIMIT}
      ) ordered), '[]'::json) AS overdue,

      COALESCE((SELECT json_agg(item) FROM (
        SELECT json_build_object(
                 'id', od.id,
                 'name', od.name,
                 'status', od.status,
                 'assignmentId', od.assignment_id,
                 'clientName', od.client_name,
                 'serviceName', od.service_name,
                 'employeeName', od.employee_name
               ) AS item
        FROM outstanding_docs od
        -- Missing before requested, and the nearest deadline first: that is the
        -- order a manager would chase them in.
        ORDER BY od.status ASC, od.due_date ASC NULLS LAST, od.client_name ASC
        LIMIT ${MANAGEMENT_LIST_LIMIT}
      ) ordered), '[]'::json) AS "outstandingDocuments",

      -- LEFT JOIN so an employee with nothing on their plate still appears —
      -- spare capacity is half of what a workload view is for.
      COALESCE((SELECT json_agg(item) FROM (
        SELECT json_build_object(
                 'employeeId', u.id,
                 'employeeName', u.name,
                 'role', u.role,
                 'openAssignments', count(o.id)::int,
                 'overdueAssignments', (count(o.id) FILTER (WHERE o.is_overdue))::int,
                 'urgentAssignments', (count(o.id) FILTER (WHERE o.priority = 'urgent'))::int,
                 'outstandingDocuments',
                   (SELECT count(*)::int FROM outstanding_docs od WHERE od.employee_id = u.id)
               ) AS item
        FROM public.users u
        LEFT JOIN open_assignments o ON o.employee_id = u.id
        GROUP BY u.id, u.name, u.role
        ORDER BY count(o.id) DESC, u.name ASC
      ) ordered), '[]'::json) AS workload`;

  const overview = rows[0];

  // Timestamps inside json_agg come back as strings, not Date objects — the
  // driver only maps real timestamp columns. Convert once here so every caller
  // gets the same Date type it gets from the other queries in this file.
  //
  // THE OFFSET IS NOT DECORATION. `due_date` is `timestamp` with no zone, and
  // json_build_object renders it as "2026-08-07T00:00:00" — no Z, no offset.
  // new Date() reads that as SERVER-LOCAL time, so on a machine in Asia/Dubai
  // it became 2026-08-06T20:00Z, and dueDateInfo (which reads a due date in UTC,
  // deliberately — see src/lib/due-date.ts) then reported the day before:
  // "Due in 5 days · 06 Aug 2026" for a deadline of 7 Aug, and 9 days overdue
  // for something 8 days overdue.
  //
  // The mirror image of the bug fixed in due-date.ts, and worth naming as such:
  // that one was correct on a Dubai laptop and wrong on Vercel, this one is
  // correct on Vercel (which runs UTC, where the parse happens to agree) and
  // wrong everywhere else — so it could not have been caught by looking at
  // production. `at time zone 'UTC'` in the SQL above makes the JSON carry
  // "+00:00", which pins the parse regardless of where this runs.
  return {
    ...overview,
    overdue: overview.overdue.map((assignment) => ({
      ...assignment,
      dueDate: new Date(assignment.dueDate),
    })),
  };
}

// ---------------------------------------------------------------------------
// Trash
// ---------------------------------------------------------------------------
// The one view that reads the rows every other query hides. Both lists in one
// statement, for the same reason as the management view above.
//
// RLS still applies, so a manager sees only their own division's trash, and an
// employee who reached this query would see nothing they could act on — the
// page itself is manager/supervisor-only, and the trigger from the
// soft_delete_trash migration refuses the write regardless.

export interface TrashedClient {
  id: string;
  name: string;
  deletedAt: Date;
  assignmentCount: number;
}

export interface TrashedAssignment {
  id: string;
  clientId: string;
  clientName: string;
  serviceName: string;
  employeeName: string;
  deletedAt: Date;
}

export interface Trash {
  clients: TrashedClient[];
  assignments: TrashedAssignment[];
}

export async function findTrash(tx: Prisma.TransactionClient): Promise<Trash> {
  const rows = await tx.$queryRaw<Trash[]>`
    SELECT
      COALESCE((SELECT json_agg(item) FROM (
        SELECT json_build_object(
                 'id', c.id,
                 'name', c.name,
                 -- at time zone 'UTC': see findDivisionOverview. The trash
                 -- prints these in Asia/Dubai, so a zone-less parse shifts
                 -- every "deleted at" by the server's offset.
                 'deletedAt', c.deleted_at at time zone 'UTC',
                 -- What restoring brings back with it, and what purging would
                 -- destroy. Trashed assignments of a trashed client are counted
                 -- too: they are all coming back or all going.
                 'assignmentCount',
                   (SELECT count(*)::int FROM public.assignments a WHERE a.client_id = c.id)
               ) AS item
        FROM public.clients c
        WHERE c.deleted_at IS NOT NULL
        ORDER BY c.deleted_at DESC
      ) ordered), '[]'::json) AS clients,

      -- Assignments under a trashed client are left out: that client's row
      -- already stands for them, and restoring it brings them back. They
      -- reappear here only if the client is restored and they are not.
      COALESCE((SELECT json_agg(item) FROM (
        SELECT json_build_object(
                 'id', a.id,
                 'clientId', a.client_id,
                 'clientName', c.name,
                 'serviceName', s.name,
                 'employeeName', e.name,
                 'deletedAt', a.deleted_at at time zone 'UTC'
               ) AS item
        FROM public.assignments a
        JOIN public.clients  c ON c.id = a.client_id
        JOIN public.services s ON s.id = a.service_id
        JOIN public.users    e ON e.id = a.employee_id
        WHERE a.deleted_at IS NOT NULL
          AND c.deleted_at IS NULL
        ORDER BY a.deleted_at DESC
      ) ordered), '[]'::json) AS assignments`;

  const trash = rows[0];

  // json_agg hands timestamps back as strings — same conversion as the
  // management view, for the same reason.
  return {
    clients: trash.clients.map((client) => ({ ...client, deletedAt: new Date(client.deletedAt) })),
    assignments: trash.assignments.map((assignment) => ({
      ...assignment,
      deletedAt: new Date(assignment.deletedAt),
    })),
  };
}
