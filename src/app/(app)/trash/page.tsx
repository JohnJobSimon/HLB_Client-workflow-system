// The trash: everything that was deleted, with the two things only this page
// can do — put it back, or destroy it for good.
//
// Gated the same way as the division overview: RLS is the real boundary and the
// trigger from the soft_delete_trash migration refuses the writes regardless,
// but the page 404s for employees so the nav never offers a view they cannot
// act in.
import Link from "next/link";
import { Trash2, Undo2 } from "lucide-react";
import { notFound } from "next/navigation";
import { canManage, withAuth } from "@/lib/current-user";
import { findTrash } from "@/lib/queries";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  Alert,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  rowClass,
} from "@/components/ui";
import { purgeAssignment, purgeClient, restoreAssignment, restoreClient } from "./actions";

// deleted_at is a real instant, not a calendar day like a due date, so it is
// shown in the firm's own time zone — "deleted at 09:40" should mean 09:40 in
// the office, whatever zone the server runs in.
const deletedAtFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dubai",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function TrashPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  const trash = await withAuth(async (tx, user) => (canManage(user) ? findTrash(tx) : null));

  if (!trash) {
    notFound();
  }

  const total = trash.clients.length + trash.assignments.length;

  return (
    <>
      <PageHeader
        title="Trash"
        description={
          total === 0
            ? "Nothing has been deleted."
            : "Deleted items stay here until someone puts them back or removes them for good."
        }
      />

      {error && <Alert>{error}</Alert>}

      <Card className="mb-8">
        <CardHeader
          title="Clients"
          subtitle={
            trash.clients.length === 0
              ? undefined
              : "Restoring a client brings its assignments back with it"
          }
        />
        <ul className="divide-y divide-border-subtle">
          {trash.clients.map((client) => (
            <li key={client.id} className={rowClass}>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{client.name}</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    Deleted {deletedAtFormat.format(client.deletedAt)} ·{" "}
                    {client.assignmentCount === 1
                      ? "1 assignment"
                      : `${client.assignmentCount} assignments`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <form action={restoreClient.bind(null, client.id)}>
                    <ConfirmButton message={`Restore ${client.name}?`}>
                      <Undo2 />
                      Restore
                    </ConfirmButton>
                  </form>
                  <form action={purgeClient.bind(null, client.id)}>
                    <ConfirmButton
                      variant="ghost"
                      message={
                        `Permanently delete ${client.name}?\n\n` +
                        `This also deletes its ${client.assignmentCount} assignment(s), ` +
                        `their stages, documents and uploaded files. It cannot be undone.`
                      }
                    >
                      <Trash2 />
                      Delete permanently
                    </ConfirmButton>
                  </form>
                </div>
              </div>
            </li>
          ))}
          {trash.clients.length === 0 && (
            <EmptyState icon={Trash2}>No deleted clients.</EmptyState>
          )}
        </ul>
      </Card>

      <Card>
        <CardHeader title="Assignments" />
        <ul className="divide-y divide-border-subtle">
          {trash.assignments.map((assignment) => (
            <li key={assignment.id} className={rowClass}>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {assignment.serviceName} ·{" "}
                    <Link
                      href={`/clients/${assignment.clientId}`}
                      className="hover:underline"
                    >
                      {assignment.clientName}
                    </Link>
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {assignment.employeeName} · Deleted{" "}
                    {deletedAtFormat.format(assignment.deletedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <form action={restoreAssignment.bind(null, assignment.id)}>
                    <ConfirmButton
                      message={`Restore the ${assignment.serviceName} assignment for ${assignment.clientName}?`}
                    >
                      <Undo2 />
                      Restore
                    </ConfirmButton>
                  </form>
                  <form action={purgeAssignment.bind(null, assignment.id)}>
                    <ConfirmButton
                      variant="ghost"
                      message={
                        `Permanently delete the ${assignment.serviceName} assignment for ` +
                        `${assignment.clientName}?\n\n` +
                        `Its stages, documents and uploaded files go with it. It cannot be undone.`
                      }
                    >
                      <Trash2 />
                      Delete permanently
                    </ConfirmButton>
                  </form>
                </div>
              </div>
            </li>
          ))}
          {trash.assignments.length === 0 && (
            <EmptyState icon={Trash2}>No deleted assignments.</EmptyState>
          )}
        </ul>
      </Card>
    </>
  );
}
