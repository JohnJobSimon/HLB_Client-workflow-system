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
           c.name      AS "clientName",
           s.name      AS "serviceName",
           e.name      AS "employeeName",
           COALESCE((
             SELECT json_agg(json_build_object(
                      'id', st.id, 'name', st.name, 'order', st."order",
                      'status', st.status, 'completedAt', st.completed_at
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
    WHERE a.id = ${assignmentId}`;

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
    ORDER BY a."createdAt" DESC`;
}

export async function findMyOpenAssignments(
  tx: Prisma.TransactionClient,
  employeeId: string,
): Promise<AssignmentSummary[]> {
  return tx.$queryRaw<AssignmentSummary[]>`
    SELECT ${ASSIGNMENT_SUMMARY_COLUMNS}
    FROM public.assignments a
    JOIN public.clients  c ON c.id = a.client_id
    JOIN public.services s ON s.id = a.service_id
    JOIN public.users    e ON e.id = a.employee_id
    WHERE a.employee_id = ${employeeId} AND a.status <> 'completed'
    ORDER BY a.priority DESC, a.due_date ASC NULLS LAST`;
}
