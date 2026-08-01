// New assignment form. Creating one also generates its stages from the
// service's fixed template — see createAssignment.
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { groupByCategory } from "@/lib/service-category";
import { createAssignment } from "../actions";
import {
  Alert,
  BackLink,
  Button,
  Card,
  CardHeader,
  Field,
  PageHeader,
  inputClass,
} from "@/components/ui";

export default async function NewAssignmentPage({
  searchParams,
}: {
  searchParams: Promise<{ clientId?: string; error?: string }>;
}) {
  const { clientId, error } = await searchParams;

  if (!clientId) {
    notFound();
  }

  // Sequential, not Promise.all — a transaction is a single connection.
  const { client, services, employees, user } = await withAuth(async (tx, currentUser) => ({
    // A trashed client takes no new work — 404 rather than a form that would
    // create an assignment nobody can see.
    client: await tx.client.findFirst({ where: { id: clientId, deletedAt: null } }),
    // Name order is the order within each category group — the categories
    // themselves are ordered by groupByCategory, not by the database.
    services: await tx.service.findMany({
      select: { id: true, name: true, category: true },
      orderBy: { name: "asc" },
    }),
    // Only a manager or supervisor can hand work to someone else, so only they
    // need the roster. Skipping it for an employee saves the round trip and
    // keeps the page from loading a list it will not render — users_select_self
    // would in any case return nothing but the caller.
    employees: canManage(currentUser)
      ? await tx.user.findMany({
          where: { divisionId: currentUser.divisionId },
          orderBy: { name: "asc" },
        })
      : [],
    user: currentUser,
  }));

  if (!client) {
    notFound();
  }

  const isManager = canManage(user);
  // An employee may only create work on an onboarded client (the rule lives in
  // assignments_insert_self_or_managers; this is the same rule stated early so
  // they get an explanation instead of a form that cannot succeed). For a
  // manager onboarding stays a warning, not a block — as it always has been.
  const blockedPendingOnboarding = !isManager && !client.onboardingApproved;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3">
        <BackLink href={`/clients/${clientId}`}>{client.name}</BackLink>
      </div>

      <PageHeader
        title="New assignment"
        description={`For ${client.name}. Stages are created automatically from the service's template.`}
      />

      {/* For a manager the onboarding gate is a warning, not a hard block — the
          brief makes it an approval step. For an employee it is the block, so
          the message says who can clear it rather than just noting the state. */}
      {!client.onboardingApproved && (
        <Alert tone="warning">
          {blockedPendingOnboarding
            ? "This client's onboarding is not approved yet — a manager must approve it before work can be assigned."
            : "This client's onboarding is not approved yet — work should not begin."}
        </Alert>
      )}

      {error && <Alert>{error}</Alert>}

      {blockedPendingOnboarding ? null : (
      <Card>
        <CardHeader title="Assignment details" />
        <form action={createAssignment} className="grid gap-5 p-6 sm:grid-cols-2">
          <input type="hidden" name="clientId" value={clientId} />
          <Field label="Service">
            {/* 21 services is too many to scan flat, so they are grouped by
                service line. <optgroup> rather than disabled heading options:
                the browser renders it as a real, unselectable group and reads
                the label out to a screen reader. */}
            <select name="serviceId" required className={inputClass}>
              {groupByCategory(services).map((group) => (
                <optgroup key={group.category} label={group.label}>
                  {group.services.map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          {/* An employee may only assign work to themselves, so there is
              nothing to choose — the field shows who it is for and posts their
              id from a hidden input, because a disabled control submits
              nothing. This is presentation only: createAssignment re-checks it,
              and the INSERT policy refuses anything else regardless. */}
          <Field label="Assigned employee">
            {isManager ? (
              <select name="employeeId" required className={inputClass}>
                {employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input type="hidden" name="employeeId" value={user.id} />
                <input type="text" value={user.name} disabled className={inputClass} />
              </>
            )}
          </Field>
          <Field label="Due date">
            <input type="date" name="dueDate" className={inputClass} />
          </Field>
          <Field label="Priority">
            <select name="priority" defaultValue="normal" required className={inputClass}>
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit">
              <Plus />
              Create assignment
            </Button>
          </div>
        </form>
      </Card>
      )}
    </div>
  );
}
