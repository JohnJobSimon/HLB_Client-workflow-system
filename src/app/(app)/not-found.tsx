// Shown by notFound() — which, in this app, usually means RLS filtered the row
// out rather than that it does not exist. The wording covers both cases without
// confirming to the caller that some other division's client exists.
import { Card, LinkButton } from "@/components/ui";

export default function NotFound() {
  return (
    <Card className="mx-auto max-w-lg p-8 text-center">
      <h1 className="text-base font-semibold text-slate-900">Not found</h1>
      <p className="mt-1.5 text-sm text-slate-500">
        This page does not exist, or it belongs to work you do not have access to.
      </p>
      <div className="mt-6">
        <LinkButton href="/dashboard" variant="secondary">
          Back to my assignments
        </LinkButton>
      </div>
    </Card>
  );
}
