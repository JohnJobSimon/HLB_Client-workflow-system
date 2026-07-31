// Assignment detail: the working screen. Stages advance here, documents are
// tracked and uploaded here, and progress % is derived from the stage counts
// on every render — never stored.
import { notFound } from "next/navigation";
import { Check, Download, FileText, Plus, Trash2 } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { findAssignmentDetail } from "@/lib/queries";
import { progressPercent } from "@/lib/progress";
import { moveAssignmentToTrash, updateStageStatus } from "../actions";
import { ConfirmButton } from "@/components/ConfirmButton";
import { addDocument, updateDocumentStatus, uploadDocumentFile } from "../documents-actions";
import { StatusSelect } from "./StatusSelect";
import { UploadField } from "./UploadField";
import {
  Alert,
  BackLink,
  Button,
  Card,
  CardHeader,
  DueDate,
  EmptyState,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  cardInset,
  inputClass,
} from "@/components/ui";

const STAGE_STATUSES = ["pending", "in_progress", "completed"] as const;
const DOCUMENT_STATUSES = ["missing", "requested", "received", "under_review"] as const;

export default async function AssignmentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;

  const { assignment, canDelete } = await withAuth(async (tx, user) => ({
    assignment: await findAssignmentDetail(tx, id),
    canDelete: canManage(user),
  }));

  if (!assignment) {
    notFound();
  }

  const progress = progressPercent(assignment.stages);
  const completedStages = assignment.stages.filter((s) => s.status === "completed").length;
  const outstandingDocuments = assignment.documents.filter(
    (document) => document.status === "missing" || document.status === "requested",
  ).length;
  const addDocumentWithId = addDocument.bind(null, assignment.id);

  return (
    <>
      <div className="mb-3">
        <BackLink href={`/clients/${assignment.clientId}`}>{assignment.clientName}</BackLink>
      </div>

      <PageHeader
        title={assignment.serviceName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span>
              {assignment.clientName} · Assigned to {assignment.employeeName}
            </span>
            <PriorityBadge priority={assignment.priority} />
            <DueDate value={assignment.dueDate} />
          </span>
        }
        action={
          <div className="rounded-xl border border-border bg-surface px-5 py-4 shadow-sm">
            <ProgressBar percent={progress} />
            <p className="mt-1.5 text-xs text-ink-muted">
              {completedStages} of {assignment.stages.length} stages complete
            </p>
          </div>
        }
      />

      {error && <Alert>{error}</Alert>}

      <Card className="mb-8">
        <CardHeader title="Stages" subtitle="Set from the service's fixed template" />
        <ol className="divide-y divide-border-subtle">
          {assignment.stages.map((stage, index) => {
            const updateStatus = updateStageStatus.bind(null, assignment.id, stage.id);
            const done = stage.status === "completed";
            return (
              <li
                key={stage.id}
                className={`flex flex-wrap items-center justify-between gap-3 py-4 ${cardInset}`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                      done ? "bg-success-soft text-success-text" : "bg-surface-muted text-ink-muted"
                    }`}
                  >
                    {done ? <Check aria-hidden className="size-3.5" /> : index + 1}
                  </span>
                  <span
                    className={`text-base font-medium ${done ? "text-ink-muted" : "text-ink"}`}
                  >
                    {stage.name}
                  </span>
                  {/* completedAt arrives as a string: it comes out of json_agg, not a column. */}
                  {stage.completedAt && (
                    <span className="text-xs text-ink-subtle">
                      {new Date(stage.completedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
                <form
                  action={async (formData: FormData) => {
                    "use server";
                    await updateStatus(formData.get("status"));
                  }}
                >
                  <StatusSelect name="status" defaultValue={stage.status} options={STAGE_STATUSES} />
                </form>
              </li>
            );
          })}
        </ol>
      </Card>

      <Card>
        <CardHeader
          title="Documents"
          subtitle={
            assignment.documents.length === 0
              ? undefined
              : `${outstandingDocuments} of ${assignment.documents.length} still outstanding`
          }
        />
        <ul className="divide-y divide-border-subtle">
          {assignment.documents.map((document) => {
            const updateStatus = updateDocumentStatus.bind(null, assignment.id, document.id);
            const uploadFile = uploadDocumentFile.bind(null, assignment.id, document.id);
            return (
              <li
                key={document.id}
                className={`flex flex-wrap items-center justify-between gap-3 py-4 ${cardInset}`}
              >
                <span className="text-base font-medium text-ink">{document.name}</span>
                <div className="flex flex-wrap items-center gap-3">
                  {document.fileUrl && (
                    <a
                      href={`/api/documents/${document.id}/download`}
                      // A standalone link needs an underline now that the
                      // action colour is black: colour alone no longer
                      // distinguishes it from the text beside it.
                      className="inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-2 hover:text-primary-hover"
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Download aria-hidden className="size-3.5 shrink-0" />
                      Download
                    </a>
                  )}
                  <UploadField action={uploadFile} hasFile={Boolean(document.fileUrl)} />
                  <form
                    action={async (formData: FormData) => {
                      "use server";
                      await updateStatus(formData.get("status"));
                    }}
                  >
                    <StatusSelect
                      name="status"
                      defaultValue={document.status}
                      options={DOCUMENT_STATUSES}
                    />
                  </form>
                </div>
              </li>
            );
          })}
          {assignment.documents.length === 0 && (
            <EmptyState icon={FileText}>
              No documents tracked yet. Add the ones this service needs from the client.
            </EmptyState>
          )}
        </ul>
        <form
          action={addDocumentWithId}
          className={`flex flex-wrap gap-2 border-t border-border bg-surface-muted/60 py-4 ${cardInset}`}
        >
          <input
            name="name"
            placeholder="e.g. Trade licence"
            required
            aria-label="Document name"
            className={`min-w-0 flex-1 ${inputClass}`}
          />
          <Button type="submit" variant="secondary">
            <Plus />
            Add document
          </Button>
        </form>
      </Card>

      {canDelete && (
        <Card className="mt-8">
          <CardHeader
            title="Delete assignment"
            subtitle="Moves it to the trash with its stages and documents — restore it from there"
          />
          <div className={`pb-6 ${cardInset}`}>
            <form action={moveAssignmentToTrash.bind(null, assignment.id)}>
              <ConfirmButton
                message={
                  `Move the ${assignment.serviceName} assignment for ${assignment.clientName} ` +
                  `to the trash?\n\nIt stops appearing in lists and on the dashboard. ` +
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
    </>
  );
}
