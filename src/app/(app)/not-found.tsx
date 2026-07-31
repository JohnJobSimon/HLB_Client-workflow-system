// Shown by notFound() — which, in this app, usually means RLS filtered the row
// out rather than that it does not exist. The wording covers both cases without
// confirming to the caller that some other division's client exists.
import { ArrowLeft, FileQuestion } from "lucide-react";
import { Card, LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <span
        aria-hidden
        className="mx-auto flex size-11 items-center justify-center rounded-full bg-surface-muted text-ink-muted"
      >
        <FileQuestion className="size-5" />
      </span>
      <h1 className="mt-4 text-base font-semibold text-ink">Not found</h1>
      <p className="mt-1.5 text-sm text-ink-muted">
        This page does not exist, or it belongs to work you do not have access to.
      </p>
      <div className="mt-6">
        <LinkButton href="/dashboard" variant="secondary">
          <ArrowLeft />
          Back to my assignments
        </LinkButton>
      </div>
    </Card>
  );
}
