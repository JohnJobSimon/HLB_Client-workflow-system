"use client";

// Compact file upload: a single small button that opens the file picker and
// submits as soon as a file is chosen — replaces the default
// "Choose File / no file selected / Upload" trio, which was noisy when
// repeated on every document row.
import { useRef } from "react";
import { useFormStatus } from "react-dom";
import { LoaderCircle, RefreshCw, Upload } from "lucide-react";

// The icon changes with the state for the same reason the label does — and the
// spinner is the only animated thing in the app, reserved for the one action
// that genuinely takes time.
function SubmitLabel({ hasFile }: { hasFile: boolean }) {
  const { pending } = useFormStatus();
  if (pending) {
    return (
      <>
        <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
        Uploading…
      </>
    );
  }
  const Icon = hasFile ? RefreshCw : Upload;
  return (
    <>
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {hasFile ? "Replace file" : "Upload file"}
    </>
  );
}

export function UploadField({
  action,
  hasFile,
}: {
  action: (formData: FormData) => Promise<void>;
  hasFile: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <form action={action} ref={formRef}>
      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs font-medium text-ink shadow-sm transition-colors hover:bg-surface-muted">
        <SubmitLabel hasFile={hasFile} />
        <input
          type="file"
          name="file"
          className="hidden"
          onChange={(event) => {
            if (event.currentTarget.files?.length) {
              formRef.current?.requestSubmit();
            }
          }}
        />
      </label>
    </form>
  );
}
