// Manager/supervisor dashboard (brief section 2 and Stage 3): everything in
// the division that needs a decision today — overdue work, documents the firm
// is still waiting on, and how the load is spread across the team.
//
// Access is gated twice on purpose. RLS is the real boundary (an employee's
// query here would return only their own row and assignments), but the page is
// hidden outright from employees so the nav doesn't advertise a view that would
// look broken to them.
import Link from "next/link";
import { notFound } from "next/navigation";
import { canManage, withAuth } from "@/lib/current-user";
import { findDivisionOverview } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import {
  Badge,
  Card,
  CardHeader,
  DueDate,
  EmptyState,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  StatTile,
  rowClass,
} from "@/components/ui";

export default async function ManagementPage() {
  const { overview, user } = await withAuth(async (tx, user) => {
    if (!canManage(user)) {
      return { user, overview: null };
    }
    return { user, overview: await findDivisionOverview(tx) };
  });

  if (!overview) {
    notFound();
  }

  const busiest = overview.workload.filter((row) => row.openAssignments > 0).length;

  return (
    <>
      <PageHeader
        title="Division overview"
        description={`All open work across your division, ${user.name.split(" ")[0]}.`}
      />

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Open assignments" value={overview.openAssignments} />
        <StatTile label="Overdue" value={overview.overdueAssignments} tone="danger" />
        <StatTile label="Marked urgent" value={overview.urgentAssignments} tone="danger" />
        <StatTile
          label="Documents outstanding"
          value={overview.outstandingDocumentCount}
          tone="warning"
        />
        <StatTile
          label="Awaiting onboarding"
          value={overview.clientsAwaitingApproval}
          tone="warning"
        />
      </div>

      <Card className="mb-6">
        <CardHeader title="Overdue assignments" subtitle="Nearest deadline first" />
        <ul className="divide-y divide-slate-100">
          {overview.overdue.map((assignment) => (
            <li key={assignment.id} className={rowClass}>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <Link
                    href={`/assignments/${assignment.id}`}
                    className="font-medium text-slate-900 hover:text-indigo-700 hover:underline"
                  >
                    {assignment.clientName}
                  </Link>
                  <p className="mt-1 text-sm text-slate-500">
                    {assignment.serviceName} · {assignment.employeeName}
                    {assignment.nextStageName ? ` · Next: ${assignment.nextStageName}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                  <div className="flex flex-wrap items-center gap-2">
                    <PriorityBadge priority={assignment.priority} />
                    <DueDate value={assignment.dueDate} />
                  </div>
                  <ProgressBar
                    percent={progressFromCounts(assignment.completedStages, assignment.totalStages)}
                  />
                </div>
              </div>
            </li>
          ))}
          {overview.overdue.length === 0 && (
            <EmptyState>Nothing is past its due date.</EmptyState>
          )}
        </ul>
      </Card>

      <Card className="mb-6">
        <CardHeader title="Documents outstanding" subtitle="Missing before requested" />
        <ul className="divide-y divide-slate-100">
          {overview.outstandingDocuments.map((document) => (
            <li key={document.id} className={`flex items-center justify-between gap-4 ${rowClass}`}>
              <div className="min-w-0">
                <Link
                  href={`/assignments/${document.assignmentId}`}
                  className="text-sm font-medium text-slate-900 hover:text-indigo-700 hover:underline"
                >
                  {document.name}
                </Link>
                <p className="mt-1 text-sm text-slate-500">
                  {document.clientName} · {document.serviceName} · {document.employeeName}
                </p>
              </div>
              <Badge value={document.status} />
            </li>
          ))}
          {overview.outstandingDocuments.length === 0 && (
            <EmptyState>Every tracked document has been received.</EmptyState>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Workload per employee"
          subtitle={`${busiest} of ${overview.workload.length} currently carrying work`}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-lg text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs tracking-wide text-slate-500 uppercase">
                <th scope="col" className="px-5 py-2.5 font-medium">
                  Employee
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Open
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Overdue
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Urgent
                </th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">
                  Docs out
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.workload.map((row) => (
                <tr key={row.employeeId} className="transition-colors hover:bg-slate-50">
                  <th scope="row" className="px-5 py-3 text-left font-normal">
                    <span className="font-medium text-slate-900">{row.employeeName}</span>
                    <span className="ml-2 text-xs text-slate-400 capitalize">{row.role}</span>
                  </th>
                  <td className="px-3 py-3 text-right font-medium text-slate-700 tabular-nums">
                    {row.openAssignments}
                  </td>
                  <Count value={row.overdueAssignments} tone="danger" />
                  <Count value={row.urgentAssignments} tone="danger" />
                  <Count value={row.outstandingDocuments} tone="warning" className="px-5" />
                </tr>
              ))}
            </tbody>
          </table>
          {overview.workload.length === 0 && <EmptyState>No employees in this division.</EmptyState>}
        </div>
      </Card>
    </>
  );
}

// A zero here means "nothing to chase", so it recedes instead of shouting.
function Count({
  value,
  tone,
  className = "px-3",
}: {
  value: number;
  tone: "danger" | "warning";
  className?: string;
}) {
  const style =
    value === 0
      ? "text-slate-300"
      : tone === "danger"
        ? "font-semibold text-rose-600"
        : "font-semibold text-amber-600";
  return <td className={`${className} py-3 text-right tabular-nums ${style}`}>{value}</td>;
}
