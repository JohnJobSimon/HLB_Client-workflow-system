import { notFound } from "next/navigation";
import Link from "next/link";
import { withAuth } from "@/lib/current-user";
import { findAssignmentDetail } from "@/lib/queries";
import { progressPercent } from "@/lib/progress";
import { updateStageStatus } from "../actions";
import { addDocument, updateDocumentStatus, uploadDocumentFile } from "../documents-actions";
import { StatusSelect } from "./StatusSelect";
import { UploadField } from "./UploadField";
import { Badge, Button, Card, CardHeader, EmptyState, ProgressBar, inputClass } from "@/components/ui";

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

  const assignment = await withAuth((tx) => findAssignmentDetail(tx, id));

  if (!assignment) {
    notFound();
  }

  const progress = progressPercent(assignment.stages);
  const addDocumentWithId = addDocument.bind(null, assignment.id);

  return (
    <>
      <Link
        href={`/clients/${assignment.clientId}`}
        className="text-sm text-slate-500 hover:text-slate-900"
      >
        ← {assignment.clientName}
      </Link>

      <div className="mt-2 mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">{assignment.serviceName}</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Assigned to {assignment.employeeName}
            {assignment.dueDate ? ` · Due ${assignment.dueDate.toLocaleDateString()}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {assignment.priority === "urgent" && <Badge value="urgent" />}
          <ProgressBar percent={progress} />
        </div>
      </div>

      {error && (
        <p className="mb-5 rounded-md border border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      <Card className="mb-6">
        <CardHeader
          title="Stages"
          action={
            <span className="text-xs text-slate-500">
              {assignment.stages.filter((s) => s.status === "completed").length} of{" "}
              {assignment.stages.length} complete
            </span>
          }
        />
        <ol className="divide-y divide-slate-100">
          {assignment.stages.map((stage, index) => {
            const updateStatus = updateStageStatus.bind(null, stage.id);
            return (
              <li key={stage.id} className="flex items-center justify-between gap-4 px-5 py-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-medium text-slate-600">
                    {index + 1}
                  </span>
                  <span className="text-sm font-medium text-slate-900">{stage.name}</span>
                  {/* completedAt arrives as a string: it comes out of json_agg, not a column. */}
                  {stage.completedAt && (
                    <span className="text-xs text-slate-400">
                      {new Date(stage.completedAt).toLocaleDateString()}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <form
                    action={async (formData: FormData) => {
                      "use server";
                      await updateStatus(formData.get("status") as (typeof STAGE_STATUSES)[number]);
                    }}
                  >
                    <StatusSelect name="status" defaultValue={stage.status} options={STAGE_STATUSES} />
                  </form>
                </div>
              </li>
            );
          })}
        </ol>
      </Card>

      <Card>
        <CardHeader title="Documents" />
        <ul className="divide-y divide-slate-100">
          {assignment.documents.map((document) => {
            const updateStatus = updateDocumentStatus.bind(null, document.id);
            const uploadFile = uploadDocumentFile.bind(null, assignment.id, document.id);
            return (
              <li key={document.id} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-900">{document.name}</span>
                  <div className="flex items-center gap-3">
                    {document.fileUrl && (
                      <a
                        href={`/api/documents/${document.id}/download`}
                        className="text-sm text-slate-600 underline hover:text-slate-900"
                        target="_blank"
                        rel="noreferrer"
                      >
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
                </div>
              </li>
            );
          })}
          {assignment.documents.length === 0 && (
            <EmptyState>No documents tracked yet.</EmptyState>
          )}
        </ul>
        <form action={addDocumentWithId} className="flex gap-2 border-t border-slate-200 p-5">
          <input
            name="name"
            placeholder="e.g. Trade licence"
            required
            className={`flex-1 ${inputClass}`}
          />
          <Button type="submit" variant="secondary">
            Add document
          </Button>
        </form>
      </Card>
    </>
  );
}
