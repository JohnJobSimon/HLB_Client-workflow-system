// Assignment detail: the working screen. Stages advance here, documents are
// tracked and uploaded here, notes are written here, and progress % is derived
// from the stage counts on every render — never stored.
//
// Sections run most-structured to least: the schedule (two fields, fixed
// meaning), then stages (fixed by the service template), then documents (a
// known list to collect), then notes (whatever none of that captured), then the
// delete panel, which is manager-only and deliberately last.
import { notFound } from "next/navigation";
import { CalendarClock, Check, Download, FileText, Plus, Trash2 } from "lucide-react";
import { canManage, withAuth } from "@/lib/current-user";
import { findAssignmentDetail } from "@/lib/queries";
import { progressPercent } from "@/lib/progress";
import { toDateInputValue } from "@/lib/due-date";
import {
  moveAssignmentToTrash,
  updateAssignmentNotes,
  updateAssignmentSchedule,
  updateStageStatus,
} from "../actions";
import { MAX_NOTES_LENGTH } from "@/lib/validation/assignment";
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
  Field,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  cardInset,
  inputClass,
  textareaClass,
} from "@/components/ui";

const STAGE_STATUSES = ["pending", "in_progress", "completed"] as const;
const DOCUMENT_STATUSES = ["missing", "requested", "received", "under_review"] as const;

// Pinned to the firm's zone and locale rather than the server's, like the trash
// page's timestamps and for the same reason: "last updated 14:20" has to mean
// 14:20 in the office, whatever zone Vercel happens to run this in.
const notesUpdatedFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dubai",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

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
  const updateNotesWithId = updateAssignmentNotes.bind(null, assignment.id);
  const updateScheduleWithId = updateAssignmentSchedule.bind(null, assignment.id);
  // Formatted in UTC, like every other read of this column — see due-date.ts.
  const dueDateValue = assignment.dueDate ? toDateInputValue(assignment.dueDate) : "";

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

      {/* Deadline and priority — the only two things about an assignment that
          change after it exists. Everyone who can render this page may edit
          them, for the same reason as the notes card below: the assignments
          SELECT and UPDATE policies carry the same predicate, so seeing an
          assignment and rescheduling it are one permission and a canEdit branch
          here would imply a distinction the database does not make. The action
          re-checks regardless. */}
      <Card className="mb-8">
        <CardHeader
          title="Deadline and priority"
          subtitle="The client, service and assigned employee are fixed once created"
        />
        <form
          action={updateScheduleWithId}
          className={`flex flex-wrap items-end gap-4 py-4 ${cardInset}`}
        >
          <Field label="Due date">
            <input
              type="date"
              name="dueDate"
              // Remount when the saved value changes, like StatusSelect and the
              // notes textarea: React does not re-apply defaultValue to an
              // element already on the page, so after a save these controls
              // would keep showing what was there before it.
              key={dueDateValue || "none"}
              defaultValue={dueDateValue}
              className={inputClass}
            />
          </Field>
          <Field label="Priority">
            <select
              name="priority"
              key={assignment.priority}
              defaultValue={assignment.priority}
              required
              className={inputClass}
            >
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </select>
          </Field>
          <Button type="submit" variant="secondary">
            <CalendarClock />
            Save schedule
          </Button>
          {/* Clearing the date is a real state — an assignment with no deadline
              is what the create form produces when the field is left blank. */}
          <p className="text-xs text-ink-subtle">Leave the date empty for no deadline.</p>
        </form>
      </Card>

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

      {/* Notes. Everyone who can render this page may edit them: the assignments
          SELECT and UPDATE policies carry the same predicate, so being able to
          see an assignment and being able to write its note are the same
          permission (see updateAssignmentNotes). That is why there is no
          canEdit branch here — adding one would imply a distinction the
          database does not make. The action re-checks regardless, because a
          server action can be called without going through this page. */}
      <Card className="mt-8">
        <CardHeader title="Notes" subtitle="Context that does not fit a stage or a document" />
        <form action={updateNotesWithId} className={`py-4 ${cardInset}`}>
          <label htmlFor="assignment-notes" className="sr-only">
            Notes
          </label>
          <textarea
            id="assignment-notes"
            name="notes"
            // Remount when the saved value changes, for the same reason
            // StatusSelect does: React does not re-apply defaultValue to an
            // element that is already on the page, so after a save the box
            // would keep showing what was typed before it.
            key={assignment.notesUpdatedAt?.toISOString() ?? "never"}
            defaultValue={assignment.notes ?? ""}
            maxLength={MAX_NOTES_LENGTH}
            placeholder="Anything worth knowing about this assignment…"
            className={`w-full ${textareaClass}`}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            {/* Keyed off the timestamp, not the text: a note that was written
                and then cleared has still been updated, and saying "no notes
                yet" about it would be false. */}
            <p className="text-sm text-ink-muted">
              {assignment.notesUpdatedAt
                ? `Last updated ${notesUpdatedFormat.format(assignment.notesUpdatedAt)}`
                : "No notes yet"}
            </p>
            <Button type="submit" variant="secondary">
              Save notes
            </Button>
          </div>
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
