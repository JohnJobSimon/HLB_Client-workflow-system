// New assignment form. Creating one also generates its stages from the
// service's fixed template — see createAssignment.
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { withAuth } from "@/lib/current-user";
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
  const { client, services, employees } = await withAuth(async (tx, user) => ({
    // A trashed client takes no new work — 404 rather than a form that would
    // create an assignment nobody can see.
    client: await tx.client.findFirst({ where: { id: clientId, deletedAt: null } }),
    // Name order is the order within each category group — the categories
    // themselves are ordered by groupByCategory, not by the database.
    services: await tx.service.findMany({
      select: { id: true, name: true, category: true },
      orderBy: { name: "asc" },
    }),
    employees: await tx.user.findMany({
      where: { divisionId: user.divisionId },
      orderBy: { name: "asc" },
    }),
  }));

  if (!client) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3">
        <BackLink href={`/clients/${clientId}`}>{client.name}</BackLink>
      </div>

      <PageHeader
        title="New assignment"
        description={`For ${client.name}. Stages are created automatically from the service's template.`}
      />

      {/* The onboarding gate is not enforced here — the brief makes it an
          approval step, not a hard block — but a manager should see it. */}
      {!client.onboardingApproved && (
        <Alert tone="warning">
          This client&rsquo;s onboarding is not approved yet — work should not begin.
        </Alert>
      )}

      {error && <Alert>{error}</Alert>}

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
          <Field label="Assigned employee">
            <select name="employeeId" required className={inputClass}>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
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
    </div>
  );
}
