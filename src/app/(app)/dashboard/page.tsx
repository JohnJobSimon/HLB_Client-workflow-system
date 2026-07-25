// Employee dashboard: my assignments, pending stages, due dates, priority
// (brief section 2). Shows the signed-in user's own assignments regardless
// of role — a manager's own assigned work shows here too.
import Link from "next/link";
import { withAuth } from "@/lib/current-user";
import { findMyOpenAssignments } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import { Badge, Card, CardHeader, EmptyState, ProgressBar } from "@/components/ui";

export default async function DashboardPage() {
  const assignments = await withAuth((tx, user) => findMyOpenAssignments(tx, user.id));

  return (
    <>
      <h1 className="mb-5 text-lg font-semibold text-slate-900">My assignments</h1>
      <Card>
        <CardHeader title={`${assignments.length} open`} />
        <ul className="divide-y divide-slate-100">
          {assignments.map((assignment) => (
            <li key={assignment.id} className="px-5 py-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <Link
                    href={`/assignments/${assignment.id}`}
                    className="font-medium text-slate-900 hover:underline"
                  >
                    {assignment.clientName}
                  </Link>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {assignment.serviceName}
                    {assignment.nextStageName
                      ? ` · Next: ${assignment.nextStageName}`
                      : " · All stages complete"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <div className="flex items-center gap-2">
                    {assignment.priority === "urgent" && <Badge value="urgent" />}
                    {assignment.dueDate && (
                      <span className="text-xs text-slate-500">
                        Due {assignment.dueDate.toLocaleDateString()}
                      </span>
                    )}
                  </div>
                  <ProgressBar
                    percent={progressFromCounts(assignment.completedStages, assignment.totalStages)}
                  />
                </div>
              </div>
            </li>
          ))}
          {assignments.length === 0 && <EmptyState>Nothing assigned to you right now.</EmptyState>}
        </ul>
      </Card>
    </>
  );
}
