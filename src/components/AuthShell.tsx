// The signed-out pages — sign in, request a reset link, choose a new password —
// share one centred, branded card. Extracted when the password reset flow was
// added, so the three of them cannot drift into three slightly different
// versions of the same screen.
import { Card } from "@/components/ui";

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3">
          <span
            aria-hidden
            className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-sm font-bold text-primary-foreground shadow-sm"
          >
            CW
          </span>
          <div className="text-center">
            {/* Same step as an in-app page title: this is the page title of
                these screens, even though the page is one small card. */}
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            <p className="mt-1.5 text-sm text-ink-muted">{subtitle}</p>
          </div>
        </div>

        <Card>{children}</Card>

        {footer && <div className="mt-6 text-center text-xs text-ink-subtle">{footer}</div>}
      </div>
    </main>
  );
}

// Same shape as the in-app Alert, but these pages are rendered outside the
// (app) layout and only ever need these two tones.
export function AuthNotice({
  tone,
  children,
}: {
  tone: "error" | "success";
  children: React.ReactNode;
}) {
  const toneClass =
    tone === "error"
      ? "border-destructive-border bg-destructive-soft text-destructive-text"
      : "border-success-border bg-success-soft text-success-text";

  return (
    <p role="alert" className={`rounded-lg border px-3 py-2 text-sm ${toneClass}`}>
      {children}
    </p>
  );
}
