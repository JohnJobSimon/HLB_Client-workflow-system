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
import {
  Briefcase,
  CircleCheck,
  FileText,
  Flame,
  TriangleAlert,
  UserPlus,
  Users,
} from "lucide-react";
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
  cardInset,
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

      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Open assignments" value={overview.openAssignments} icon={Briefcase} />
        <StatTile
          label="Overdue"
          value={overview.overdueAssignments}
          tone="danger"
          icon={TriangleAlert}
        />
        <StatTile
          label="Marked urgent"
          value={overview.urgentAssignments}
          tone="danger"
          icon={Flame}
        />
        <StatTile
          label="Documents outstanding"
          value={overview.outstandingDocumentCount}
          tone="warning"
          icon={FileText}
        />
        <StatTile
          label="Awaiting onboarding"
          value={overview.clientsAwaitingApproval}
          tone="warning"
          icon={UserPlus}
        />
      </div>

      <Card className="mb-8">
        <CardHeader title="Overdue assignments" subtitle="Nearest deadline first" />
        <ul className="divide-y divide-border-subtle">
          {overview.overdue.map((assignment) => (
            <li key={assignment.id} className={rowClass}>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <Link
                    href={`/assignments/${assignment.id}`}
                    className="font-medium text-ink hover:underline"
                  >
                    {assignment.clientName}
                  </Link>
                  <p className="mt-1 text-sm text-ink-muted">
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
          {/* Both this and the documents list below are good news when empty,
              not an absence, so they get a tick rather than an empty tray. */}
          {overview.overdue.length === 0 && (
            <EmptyState icon={CircleCheck}>Nothing is past its due date.</EmptyState>
          )}
        </ul>
      </Card>

      <Card className="mb-8">
        <CardHeader title="Documents outstanding" subtitle="Missing before requested" />
        <ul className="divide-y divide-border-subtle">
          {overview.outstandingDocuments.map((document) => (
            <li key={document.id} className={`flex items-center justify-between gap-4 ${rowClass}`}>
              <div className="min-w-0">
                <Link
                  href={`/assignments/${document.assignmentId}`}
                  className="text-base font-medium text-ink hover:underline"
                >
                  {document.name}
                </Link>
                <p className="mt-1 text-sm text-ink-muted">
                  {document.clientName} · {document.serviceName} · {document.employeeName}
                </p>
              </div>
              <Badge value={document.status} />
            </li>
          ))}
          {overview.outstandingDocuments.length === 0 && (
            <EmptyState icon={CircleCheck}>Every tracked document has been received.</EmptyState>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader
          title="Workload per employee"
          subtitle={`${busiest} of ${overview.workload.length} currently carrying work — select a name to see their assignments`}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-lg text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs tracking-wide text-ink-muted uppercase">
                <th scope="col" className={`py-3 font-medium ${cardInset}`}>
                  Employee
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Open
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Overdue
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Urgent
                </th>
                <th scope="col" className={`py-3 text-right font-medium ${cardInset}`}>
                  Docs out
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {overview.workload.map((row) => (
                <tr key={row.employeeId} className="transition-colors hover:bg-surface-muted">
                  {/* The drill-down: a count answers "who is loaded", and the
                      next question is always "with what". The link sits on the
                      name rather than the whole <tr> — a row cannot contain an
                      anchor, and wrapping every cell in one would announce five
                      links to the same place; the existing row hover is what
                      makes the target read as one strip. */}
                  <th scope="row" className={`py-3.5 text-left font-normal ${cardInset}`}>
                    <Link
                      href={`/management/employees/${row.employeeId}`}
                      className="font-medium text-ink hover:underline"
                    >
                      {row.employeeName}
                    </Link>
                    <span className="ml-2 text-xs text-ink-subtle capitalize">{row.role}</span>
                  </th>
                  <td className="px-3 py-3.5 text-right font-medium text-ink tabular-nums">
                    {row.openAssignments}
                  </td>
                  <Count value={row.overdueAssignments} tone="danger" />
                  <Count value={row.urgentAssignments} tone="danger" />
                  <Count value={row.outstandingDocuments} tone="warning" className={cardInset} />
                </tr>
              ))}
            </tbody>
          </table>
          {overview.workload.length === 0 && (
            <EmptyState icon={Users}>No employees in this division.</EmptyState>
          )}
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
      ? "text-ink-subtle"
      : tone === "danger"
        ? "font-semibold text-destructive-text"
        : "font-semibold text-warning-text";
  return <td className={`${className} py-3.5 text-right tabular-nums ${style}`}>{value}</td>;
}
