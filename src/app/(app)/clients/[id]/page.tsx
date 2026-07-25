import Link from "next/link";
import { notFound } from "next/navigation";
import { withAuth, canManage } from "@/lib/current-user";
import { findAssignmentsForClient } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import { updateClient, approveOnboarding } from "../actions";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  ProgressBar,
  inputClass,
} from "@/components/ui";

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  // Sequential, not Promise.all: a transaction is a single connection.
  const { client, assignments, divisions, user } = await withAuth(async (tx, user) => ({
    user,
    client: await tx.client.findUnique({ where: { id } }),
    assignments: await findAssignmentsForClient(tx, id),
    divisions: await tx.division.findMany({ orderBy: { name: "asc" } }),
  }));

  if (!client) {
    notFound();
  }

  const canEdit = canManage(user);
  const updateClientWithId = updateClient.bind(null, client.id);
  const approveOnboardingWithId = approveOnboarding.bind(null, client.id);

  return (
    <>
      <Link href="/clients" className="text-sm text-slate-500 hover:text-slate-900">
        ← Clients
      </Link>
      <h1 className="mt-2 mb-5 text-lg font-semibold text-slate-900">{client.name}</h1>

      {!client.onboardingApproved && (
        <div className="mb-5 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>Onboarding is not yet approved — work should not begin.</span>
          {canEdit && (
            <form action={approveOnboardingWithId}>
              <button type="submit" className="font-medium underline hover:no-underline">
                Approve onboarding
              </button>
            </form>
          )}
        </div>
      )}

      {error && (
        <p className="mb-5 rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      <Card className="mb-6">
        <CardHeader title="Details" />
        <form action={updateClientWithId} className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Name">
            <input name="name" defaultValue={client.name} required disabled={!canEdit} className={inputClass} />
          </Field>
          <Field label="Division">
            <select
              name="divisionId"
              defaultValue={client.divisionId}
              required
              disabled={!canEdit}
              className={inputClass}
            >
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="TRN">
            <input name="trn" defaultValue={client.trn ?? ""} disabled={!canEdit} className={inputClass} />
          </Field>
          <Field label="Contact name">
            <input
              name="contactName"
              defaultValue={client.contactName ?? ""}
              disabled={!canEdit}
              className={inputClass}
            />
          </Field>
          <Field label="Contact email">
            <input
              name="contactEmail"
              type="email"
              defaultValue={client.contactEmail ?? ""}
              disabled={!canEdit}
              className={inputClass}
            />
          </Field>
          <Field label="Contact phone">
            <input
              name="contactPhone"
              defaultValue={client.contactPhone ?? ""}
              disabled={!canEdit}
              className={inputClass}
            />
          </Field>
          {canEdit && (
            <div className="sm:col-span-2">
              <Button type="submit">Save changes</Button>
            </div>
          )}
        </form>
      </Card>

      <Card>
        <CardHeader
          title="Assignments"
          action={
            canEdit ? (
              <Link
                href={`/assignments/new?clientId=${client.id}`}
                className="text-sm font-medium text-slate-600 hover:text-slate-900"
              >
                + New assignment
              </Link>
            ) : undefined
          }
        />
        <ul className="divide-y divide-slate-100">
          {assignments.map((assignment) => (
            <li key={assignment.id} className="flex items-start justify-between gap-4 px-5 py-4">
              <div className="min-w-0">
                <Link
                  href={`/assignments/${assignment.id}`}
                  className="font-medium text-slate-900 hover:underline"
                >
                  {assignment.serviceName}
                </Link>
                <p className="mt-0.5 text-sm text-slate-500">{assignment.employeeName}</p>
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
            </li>
          ))}
          {assignments.length === 0 && <EmptyState>No assignments yet.</EmptyState>}
        </ul>
      </Card>
    </>
  );
}
