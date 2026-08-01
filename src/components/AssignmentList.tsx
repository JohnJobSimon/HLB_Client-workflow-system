// One rendering of "a list of somebody's open assignments", shared by the
// employee dashboard and the manager's workload drill-down.
//
// It exists because those two lists answer the same question about different
// people — what is on this person's plate, how urgent is it, and what is the
// next thing to do — and they were going to be read side by side by the same
// manager. Extracted from the dashboard rather than written fresh, so the row a
// manager sees when drilling into an employee is character-for-character the
// row that employee sees on their own dashboard.
//
// Deliberately not used by the client detail page or the management overdue
// list: those lead with a different field (the service, and the client with its
// employee) because the reader already knows the one this component leads with.
// Forcing all four through one component would mean a prop for which line goes
// first, which is a component that no longer decides anything.
import Link from "next/link";
import { CircleCheck, type LucideIcon } from "lucide-react";
import type { AssignmentSummary } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import { DueDate, EmptyState, PriorityBadge, ProgressBar, rowClass } from "@/components/ui";

export function AssignmentList({
  assignments,
  emptyMessage,
  emptyIcon = CircleCheck,
}: {
  assignments: AssignmentSummary[];
  emptyMessage: string;
  // An empty list here is normally good news — nothing is late, nobody is
  // overloaded — so the tick is the default rather than an empty tray.
  emptyIcon?: LucideIcon;
}) {
  return (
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
      {assignments.length === 0 && <EmptyState icon={emptyIcon}>{emptyMessage}</EmptyState>}
    </ul>
  );
}
