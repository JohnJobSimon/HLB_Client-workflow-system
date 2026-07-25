import Link from "next/link";
import { notFound } from "next/navigation";
import { withAuth } from "@/lib/current-user";
import { createAssignment } from "../actions";
import { Button, Card, CardHeader, Field, inputClass } from "@/components/ui";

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
    client: await tx.client.findUnique({ where: { id: clientId } }),
    services: await tx.service.findMany({ orderBy: { name: "asc" } }),
    employees: await tx.user.findMany({
      where: { divisionId: user.divisionId },
      orderBy: { name: "asc" },
    }),
  }));

  if (!client) {
    notFound();
  }

  return (
    <>
      <Link href={`/clients/${clientId}`} className="text-sm text-slate-500 hover:text-slate-900">
        ← {client.name}
      </Link>
      <h1 className="mt-2 mb-5 text-lg font-semibold text-slate-900">New assignment</h1>

      {error && (
        <p className="mb-5 rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      <Card>
        <CardHeader title={`For ${client.name}`} />
        <form action={createAssignment} className="grid gap-4 p-5 sm:grid-cols-2">
          <input type="hidden" name="clientId" value={clientId} />
          <Field label="Service">
            <select name="serviceId" required className={inputClass}>
              {services.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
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
            <Button type="submit">Create assignment</Button>
          </div>
        </form>
      </Card>
    </>
  );
}
