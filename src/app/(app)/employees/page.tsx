// Employee management — the page that replaces opening the Supabase dashboard
// to add or remove staff.
//
// Gated exactly like /management: RLS is the real boundary (an employee running
// this query would see only their own row), and canManage() on top turns that
// into an honest 404 rather than a page that renders one person and no actions.
import { notFound } from "next/navigation";
import { Users, UserX } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { findEmployees } from "@/lib/employee-queries";
import { adminApiConfigured } from "@/lib/supabase/admin";
import { employeeFiltersSchema } from "@/lib/validation/employee";
import {
  Alert,
  Badge,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  cardInset,
} from "@/components/ui";
import { InviteEmployeeDialog } from "./InviteEmployeeDialog";
import { EmployeeFilterBar } from "./EmployeeFilterBar";
import { EmployeeActions, type EmployeeActionKey } from "./EmployeeActions";
import {
  inviteEmployee,
  reactivateEmployee,
  removeEmployee,
  resendInvitation,
  sendPasswordReset,
  suspendEmployee,
} from "./actions";

// Dates are formatted in one place, pinned to UTC in en-GB, for the reason
// src/lib/due-date.ts documents at length: toLocaleDateString() would use the
// *server's* locale and zone, which is Asia/Dubai on a laptop and UTC on Vercel.
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatDate(value: Date | null): string {
  return value ? DATE_FORMAT.format(value) : "—";
}

// Which menu items make sense for a given row. Presentation only — every action
// re-checks its own preconditions server-side, so this list being wrong would
// make the UI confusing, never insecure.
function availableActions(
  status: string,
  isSelf: boolean,
): EmployeeActionKey[] {
  if (isSelf) {
    // Suspending or removing yourself is refused by the database trigger, so
    // the menu does not offer it. A reset link for your own account is
    // legitimate, and the /forgot-password page offers it anyway.
    return ["reset"];
  }

  if (status === "suspended") {
    return ["reactivate", "remove"];
  }

  if (status === "invited") {
    return ["resend", "suspend", "remove"];
  }

  return ["reset", "suspend", "remove"];
}

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;

  // .catch() on each field means a stale bookmark or a hand-edited query string
  // degrades to the default rather than throwing — see the schema.
  const filters = employeeFiltersSchema.parse({
    q: params.q,
    divisionId: params.divisionId,
    role: params.role,
    status: params.status,
    sort: params.sort,
    direction: params.direction,
  });

  const { employees, divisions, user } = await withAuth(async (tx, currentUser) => {
    if (!canManage(currentUser)) {
      return { user: currentUser, employees: null, divisions: [] };
    }

    return {
      user: currentUser,
      employees: await findEmployees(tx, filters),
      // Every division is readable (divisions_select_authenticated), which is
      // what lets the filter name one. Inviting is still restricted to the
      // caller's own — see the dialog and the invite action.
      divisions: await tx.division.findMany({ orderBy: { name: "asc" } }),
    };
  });

  if (!employees) {
    notFound();
  }

  const notice = typeof params.notice === "string" ? params.notice : undefined;
  const error = typeof params.error === "string" ? params.error : undefined;
  const ownDivision = divisions.filter((division) => division.id === user.divisionId);
  const filtered = Boolean(filters.q || filters.divisionId || filters.role || filters.status);

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone with an account in your division."
        action={
          <InviteEmployeeDialog
            action={inviteEmployee}
            divisions={ownDivision}
            defaultDivisionId={user.divisionId}
            disabledReason={
              adminApiConfigured()
                ? undefined
                : "Inviting is unavailable until SUPABASE_SERVICE_ROLE_KEY is configured"
            }
          />
        }
      />

      {/* Without the service-role key every action here throws. Saying so once,
          up front, beats six identical failures discovered one button at a
          time. */}
      {!adminApiConfigured() && (
        <Alert tone="warning">
          Employee management is read-only: <code>SUPABASE_SERVICE_ROLE_KEY</code> is not set on
          this deployment, so invitations and account changes cannot reach Supabase.
        </Alert>
      )}

      {notice && <Alert tone="success">{notice}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}

      <EmployeeFilterBar divisions={divisions} current={filters} />

      <Card>
        <CardHeader
          title={filtered ? "Matching employees" : "All employees"}
          subtitle={`${employees.length} ${employees.length === 1 ? "person" : "people"}`}
        />

        <div className="overflow-x-auto">
          <table className="w-full min-w-4xl text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs tracking-wide text-ink-muted uppercase">
                <th scope="col" className={`py-3 font-medium ${cardInset}`}>
                  Name
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Role
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Division
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Invited
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Last login
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Active work
                </th>
                <th scope="col" className={`py-3 text-right font-medium ${cardInset}`}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {employees.map((employee) => {
                const isSelf = employee.id === user.id;
                return (
                  <tr key={employee.id} className="transition-colors hover:bg-surface-muted">
                    <th scope="row" className={`py-4 text-left font-normal ${cardInset}`}>
                      <a
                        href={`/employees/${employee.id}`}
                        className="font-medium text-ink hover:underline"
                      >
                        {employee.name}
                      </a>
                      {isSelf && <span className="ml-2 text-xs text-ink-subtle">(you)</span>}
                      <p className="mt-0.5 text-xs text-ink-muted">{employee.email}</p>
                    </th>
                    <td className="px-3 py-4 text-ink-muted capitalize">{employee.role}</td>
                    <td className="px-3 py-4 text-ink-muted">{employee.divisionName}</td>
                    <td className="px-3 py-4">
                      <Badge value={employee.status} />
                    </td>
                    <td className="px-3 py-4 text-ink-muted tabular-nums">
                      {formatDate(employee.invitedAt)}
                    </td>
                    <td className="px-3 py-4 text-ink-muted tabular-nums">
                      {/* Never signed in is a different fact from "a while ago",
                          and it is the one that tells a manager an invitation
                          needs chasing. */}
                      {employee.lastLoginAt ? formatDate(employee.lastLoginAt) : "Never"}
                    </td>
                    <td
                      className={`px-3 py-4 text-right tabular-nums ${
                        employee.activeAssignments === 0
                          ? "text-ink-subtle"
                          : "font-medium text-ink"
                      }`}
                    >
                      {employee.activeAssignments}
                    </td>
                    <td className={`py-4 ${cardInset}`}>
                      <EmployeeActions
                        employeeId={employee.id}
                        employeeName={employee.name}
                        available={availableActions(employee.status, isSelf)}
                        actions={{
                          resend: resendInvitation,
                          suspend: suspendEmployee,
                          reactivate: reactivateEmployee,
                          reset: sendPasswordReset,
                          remove: removeEmployee,
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {employees.length === 0 && (
            <EmptyState icon={filtered ? UserX : Users}>
              {filtered
                ? "No employee matches those filters."
                : "Nobody has an account in this division yet."}
            </EmptyState>
          )}
        </div>
      </Card>
    </>
  );
}
