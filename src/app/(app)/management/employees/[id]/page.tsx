// Workload drill-down: the assignments behind one row of the division
// overview's "Workload per employee" table.
//
// WHY A PAGE AND NOT AN EXPANDING ROW. The table answers "who is loaded"; the
// question it provokes is "loaded with what", and that answer is a list of
// assignments each of which is somewhere to go next. A page gives that list a
// URL a manager can keep open beside the overview, and keeps the overview a
// Server Component with no client state.
//
// WHAT IT SHOWS. The same open assignments the workload row counts —
// status <> completed, nothing trashed — so the list length matches the "Open"
// number that was clicked. It is rendered by AssignmentList, the component the
// employee's own dashboard uses, so a manager and the employee are looking at
// the same rows.
//
// ACCESS. No new policy, and none is needed. RLS already scopes both reads:
// users_select_division_for_managers means a manager resolves employees in
// their own division and nobody else's, and assignments_select_own_or_division
// means the list is their division's work. An out-of-division employee id
// therefore reads as null and 404s here, without this page repeating the
// division rule. The canManage gate on top is the same one /management carries,
// for the same reason: an employee reaching this URL would get a page that is
// empty rather than one that is refused, and the nav should not hint at a view
// that is not theirs.
import { notFound } from "next/navigation";
import { Briefcase } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { findOpenAssignmentsForEmployee } from "@/lib/queries";
import { AssignmentList } from "@/components/AssignmentList";
import { BackLink, Card, CardHeader, PageHeader } from "@/components/ui";

export default async function EmployeeWorkloadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const { employee, assignments } = await withAuth(async (tx, user) => {
    if (!canManage(user)) {
      return { employee: null, assignments: [] };
    }

    // Sequential, not Promise.all — a transaction is a single connection.
    const employee = await tx.user.findUnique({
      where: { id },
      select: { id: true, name: true, role: true },
    });

    // The id is not validated with Zod before this: it is a route parameter
    // used only as an equality predicate in two parameterised queries, and an
    // id that matches nothing gives the same 404 as one that is not a uuid.
    if (!employee) {
      return { employee: null, assignments: [] };
    }

    return { employee, assignments: await findOpenAssignmentsForEmployee(tx, employee.id) };
  });

  if (!employee) {
    notFound();
  }

  const urgent = assignments.filter((assignment) => assignment.priority === "urgent").length;

  return (
    <>
      <div className="mb-3">
        <BackLink href="/management">Division overview</BackLink>
      </div>

      <PageHeader
        title={employee.name}
        description={
          <span className="flex flex-wrap items-center gap-1">
            <span className="capitalize">{employee.role}</span>
            <span>
              ·{" "}
              {assignments.length === 0
                ? "no open assignments"
                : `${assignments.length} open${urgent > 0 ? ` · ${urgent} marked urgent` : ""}`}
            </span>
          </span>
        }
      />

      <Card>
        <CardHeader title="Open assignments" subtitle="Most urgent first" />
        <AssignmentList
          assignments={assignments}
          emptyMessage={`${employee.name} has no open assignments.`}
          // Spare capacity, not good news that nothing is late — the tick this
          // component defaults to would read as the wrong kind of empty.
          emptyIcon={Briefcase}
        />
      </Card>
    </>
  );
}
