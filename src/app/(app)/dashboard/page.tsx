// Employee dashboard: my assignments, pending stages, due dates, priority
// (brief section 2). Shows the signed-in user's own assignments regardless
// of role — a manager's own assigned work shows here too.
import { withAuth } from "@/lib/current-user";
import { findOpenAssignmentsForEmployee } from "@/lib/queries";
import { dueDateInfo } from "@/lib/due-date";
import { AssignmentList } from "@/components/AssignmentList";
import { Card, CardHeader, PageHeader } from "@/components/ui";

export default async function DashboardPage() {
  const assignments = await withAuth((tx, user) => findOpenAssignmentsForEmployee(tx, user.id));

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
        {/* The row rendering lives in AssignmentList, shared with the manager's
            workload drill-down — what a manager sees when they click an
            employee is the same row that employee reads here. An empty
            dashboard is a good state, not a missing one. */}
        <AssignmentList
          assignments={assignments}
          emptyMessage="Nothing assigned to you right now."
        />
      </Card>
    </>
  );
}
