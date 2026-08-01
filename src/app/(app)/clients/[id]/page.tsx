// Client detail: the record itself, its onboarding gate, and every assignment
// held against it. Managers/supervisors can edit; employees see the same page
// read-only (the form fields disable, and RLS refuses the write regardless).
import Link from "next/link";
import { Briefcase, CircleCheck, Plus, Trash2 } from "lucide-react";
import { notFound } from "next/navigation";
import { withAuth, canManage } from "@/lib/current-user";
import { findAssignmentsForClient } from "@/lib/queries";
import { progressFromCounts } from "@/lib/progress";
import { updateClient, approveOnboarding, moveClientToTrash } from "../actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  Alert,
  BackLink,
  Button,
  Card,
  CardHeader,
  DueDate,
  EmptyState,
  Field,
  LinkButton,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  cardInset,
  inputClass,
  rowClass,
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
  //
  // No `include: { division: true }` on the client: Prisma resolves an include
  // with a second SELECT, and this page already loads every division for the
  // dropdown below. Two round trips for one row's division name, when the name
  // is in a list we were fetching anyway.
  const { client, assignments, divisions, user } = await withAuth(async (tx, user) => ({
    user,
    // findFirst, not findUnique: a trashed client is a 404 here, and only
    // /trash can still see it.
    client: await tx.client.findFirst({ where: { id, deletedAt: null } }),
    assignments: await findAssignmentsForClient(tx, id),
    divisions: await tx.division.findMany({ orderBy: { name: "asc" } }),
  }));

  if (!client) {
    notFound();
  }

  const clientDivision = divisions.find((division) => division.id === client.divisionId);

  const canEdit = canManage(user);
  // Editing the client and approving its onboarding stay manager-only; creating
  // an assignment no longer is. An employee may start their own work here once
  // the client is onboarded — the same rule the form and the INSERT policy
  // apply, stated here so they are not offered a button that leads to a refusal.
  const canCreateAssignment = canEdit || client.onboardingApproved;
  const updateClientWithId = updateClient.bind(null, client.id);
  const approveOnboardingWithId = approveOnboarding.bind(null, client.id);

  return (
    <>
      <div className="mb-3">
        <BackLink href="/clients">Clients</BackLink>
      </div>

      <PageHeader
        title={client.name}
        description={
          <>
            {clientDivision?.name}
            {client.trn ? ` · TRN ${client.trn}` : ""} ·{" "}
            {assignments.length === 1 ? "1 assignment" : `${assignments.length} assignments`}
          </>
        }
        action={
          canCreateAssignment ? (
            <LinkButton href={`/assignments/new?clientId=${client.id}`}>
              <Plus />
              New assignment
            </LinkButton>
          ) : undefined
        }
      />

      {!client.onboardingApproved && (
        <Alert
          tone="warning"
          action={
            canEdit ? (
              <form action={approveOnboardingWithId}>
                <Button type="submit" variant="secondary">
                  <CircleCheck />
                  Approve onboarding
                </Button>
              </form>
            ) : undefined
          }
        >
          Onboarding is not yet approved — work should not begin.
        </Alert>
      )}

      {error && <Alert>{error}</Alert>}

      <Card className="mb-8">
        <CardHeader
          title="Details"
          subtitle={canEdit ? undefined : "Read-only — managers and supervisors can edit"}
        />
        <form action={updateClientWithId} className="grid gap-5 p-6 sm:grid-cols-2">
          <Field label="Name">
            <input
              name="name"
              defaultValue={client.name}
              required
              disabled={!canEdit}
              className={inputClass}
            />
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
            <input
              name="trn"
              defaultValue={client.trn ?? ""}
              disabled={!canEdit}
              className={inputClass}
            />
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

      {canEdit && (
        <Card className="mb-8">
          <CardHeader
            title="Delete client"
            subtitle="Moves it to the trash, with its assignments — restore or remove it for good from there"
          />
          <div className={`pb-6 ${cardInset}`}>
            <form action={moveClientToTrash.bind(null, client.id)}>
              <ConfirmButton
                message={
                  `Move ${client.name} to the trash?\n\n` +
                  `${assignments.length} assignment(s) go with it and stop appearing in lists. ` +
                  `You can restore it from Trash.`
                }
              >
                <Trash2 />
                Move to trash
              </ConfirmButton>
            </form>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Assignments" />
        <ul className="divide-y divide-border-subtle">
          {assignments.map((assignment) => (
            <li key={assignment.id} className={rowClass}>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <Link
                    href={`/assignments/${assignment.id}`}
                    className="font-medium text-ink hover:underline"
                  >
                    {assignment.serviceName}
                  </Link>
                  <p className="mt-1 text-sm text-ink-muted">
                    {assignment.employeeName}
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
          {assignments.length === 0 && (
            <EmptyState icon={Briefcase}>No assignments yet.</EmptyState>
          )}
        </ul>
      </Card>
    </>
  );
}
