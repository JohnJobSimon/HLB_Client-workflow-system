// One employee: their profile, account state, and the work currently on their
// plate.
//
// Same gate as the list — canManage() for the page, RLS for the rows. An id
// from another division resolves to null here (users_select_division_for_managers
// does not match it) and becomes a 404, so no division comparison happens in
// this file.
import { notFound } from "next/navigation";
import { Briefcase } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { findEmployeeById } from "@/lib/employee-queries";
import { findOpenAssignmentsForEmployee } from "@/lib/queries";
import { employeeIdSchema } from "@/lib/validation/employee";
import { AssignmentList } from "@/components/AssignmentList";
import {
  Alert,
  BackLink,
  Badge,
  Card,
  CardHeader,
  PageHeader,
  cardInset,
} from "@/components/ui";

const DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  // Asia/Dubai, like the trash page: a "last login" is read as a wall-clock
  // moment by someone sitting in the office, unlike a due date, which is a
  // calendar day and is therefore pinned to UTC.
  timeZone: "Asia/Dubai",
});

export default async function EmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const { id } = await params;
  const { notice, error } = await searchParams;

  const parsed = employeeIdSchema.safeParse(id);
  if (!parsed.success) {
    notFound();
  }

  const { employee, assignments } = await withAuth(async (tx, currentUser) => {
    if (!canManage(currentUser)) {
      return { employee: null, assignments: [] };
    }

    const found = await findEmployeeById(tx, parsed.data);

    return {
      employee: found,
      // Sequential, not parallel: a transaction is one connection, so
      // Promise.all here would serialize anyway and warn while doing it (see
      // the note at the top of src/lib/db.ts).
      assignments: found ? await findOpenAssignmentsForEmployee(tx, found.id) : [],
    };
  });

  if (!employee) {
    notFound();
  }

  return (
    <>
      <div className="mb-6">
        <BackLink href="/employees">All employees</BackLink>
      </div>

      <PageHeader
        title={employee.name}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{employee.email}</span>
            <span aria-hidden>·</span>
            <span className="capitalize">{employee.role}</span>
            <span aria-hidden>·</span>
            <span>{employee.divisionName}</span>
            <Badge value={employee.status} />
          </span>
        }
      />

      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      <Card className="mb-8">
        <CardHeader title="Account" subtitle="Set when the invitation was sent and used" />
        <dl className={`grid gap-x-8 gap-y-4 py-4 sm:grid-cols-2 ${cardInset}`}>
          <Detail label="Phone" value={employee.phone ?? "—"} />
          <Detail label="Status" value={<Badge value={employee.status} />} />
          <Detail
            label="Invited"
            value={employee.invitedAt ? DATE_TIME_FORMAT.format(employee.invitedAt) : "—"}
          />
          <Detail label="Invited by" value={employee.invitedByName ?? "—"} />
          <Detail
            label="Last login"
            value={
              employee.lastLoginAt ? DATE_TIME_FORMAT.format(employee.lastLoginAt) : "Never signed in"
            }
          />
          <Detail label="Account created" value={DATE_TIME_FORMAT.format(employee.createdAt)} />
        </dl>
      </Card>

      <Card>
        <CardHeader
          title="Open assignments"
          subtitle={
            employee.activeAssignments === 0
              ? "Nothing outstanding — this account can be removed"
              : `${employee.activeAssignments} in progress`
          }
        />
        {/* The same component the dashboard uses, so what a manager reads here
            is character-for-character the row this employee reads as their own
            work. */}
        <AssignmentList
          assignments={assignments}
          emptyIcon={Briefcase}
          emptyMessage="No open assignments."
        />
      </Card>
    </>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{value}</dd>
    </div>
  );
}
