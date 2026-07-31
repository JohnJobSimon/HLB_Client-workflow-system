// Employee dashboard: my assignments, pending stages, due dates, priority
// (brief section 2). Shows the signed-in user's own assignments regardless
// of role — a manager's own assigned work shows here too.
import Link from "next/link";
import { CircleCheck } from "lucide-react";
import { withAuth } from "@/lib/current-user";
import { findMyOpenAssignments } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import { dueDateInfo } from "@/lib/due-date";
import {
  Card,
  CardHeader,
  DueDate,
  EmptyState,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  rowClass,
} from "@/components/ui";

export default async function DashboardPage() {
  const assignments = await withAuth((tx, user) => findMyOpenAssignments(tx, user.id));

  // Worth calling out at the top: the query already sorts urgent-and-soonest
  // first, but a count tells you whether to read the list at all.
  const needsAttention = assignments.filter(
    (assignment) =>
      assignment.priority === "urgent" ||
      (assignment.dueDate && dueDateInfo(assignment.dueDate).urgency !== "scheduled"),
  ).length;

  return (
    <>
      <PageHeader
        title="My assignments"
        description={
          assignments.length === 0
            ? "Nothing is assigned to you at the moment."
            : needsAttention > 0
              ? `${assignments.length} open · ${needsAttention} needing attention`
              : `${assignments.length} open`
        }
      />

      <Card>
        <CardHeader title="Open work" subtitle="Most urgent first" />
        <ul className="divide-y divide-border-subtle">
          {assignments.map((assignment) => (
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
                    {assignment.serviceName}
                    {assignment.nextStageName
                      ? ` · Next: ${assignment.nextStageName}`
                      : " · All stages complete"}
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
          {/* An empty dashboard is a good state, not a missing one. */}
          {assignments.length === 0 && (
            <EmptyState icon={CircleCheck}>Nothing assigned to you right now.</EmptyState>
          )}
        </ul>
      </Card>
    </>
  );
}
