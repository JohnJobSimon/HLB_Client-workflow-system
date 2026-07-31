// Shared presentational primitives. Deliberately small and prop-driven —
// enough to keep pages visually consistent without pulling in a UI library.
//
// The rule these follow: a page should never hand-roll a card, a banner or a
// status colour. Every one of those existed as copy-pasted class strings
// before, and they had already drifted apart by a shade or a padding step.
//
// Colour comes exclusively from the semantic tokens defined in globals.css —
// no file below this one names a hue. See that file for what each token means.
import Link from "next/link";
import { dueDateInfo, type DueDateUrgency } from "@/lib/due-date";

// Every badge is the same recipe: soft background, matching ring, strong text.
// Written out per status rather than derived, because the mapping from a status
// to a *meaning* is the interesting part and is worth reading at a glance.
const STATUS_STYLES: Record<string, string> = {
  // stage statuses
  pending: "bg-surface-muted text-ink-muted ring-border",
  in_progress: "bg-info-soft text-info-text ring-info-border",
  completed: "bg-success-soft text-success-text ring-success-border",
  // document statuses
  missing: "bg-destructive-soft text-destructive-text ring-destructive-border",
  requested: "bg-warning-soft text-warning-text ring-warning-border",
  received: "bg-success-soft text-success-text ring-success-border",
  under_review: "bg-info-soft text-info-text ring-info-border",
  // priority / onboarding
  urgent: "bg-destructive-soft text-destructive-text ring-destructive-border",
  normal: "bg-surface-muted text-ink-muted ring-border",
};

export function humanize(value: string) {
  return value.replace(/_/g, " ");
}

// Shared with the status <select> controls so a status reads the same whether
// it is displayed or being edited.
export function statusClass(value: string) {
  return STATUS_STYLES[value] ?? STATUS_STYLES.normal;
}

export function Badge({ value, label }: { value: string; label?: string }) {
  const style = STATUS_STYLES[value] ?? STATUS_STYLES.normal;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${style}`}
    >
      {label ?? humanize(value)}
    </span>
  );
}

// Priority is a manager-set flag; only "urgent" is worth the ink.
export function PriorityBadge({ priority }: { priority: string }) {
  if (priority !== "urgent") return null;
  return <Badge value="urgent" />;
}

// ---------------------------------------------------------------------------
// Deadlines
// ---------------------------------------------------------------------------
// One rendering of a due date for the whole app, so "overdue" reads the same
// on the dashboard, the client page and the management view.
const URGENCY_STYLES: Record<DueDateUrgency, string> = {
  overdue: "bg-destructive-soft text-destructive-text ring-destructive-border",
  due_soon: "bg-warning-soft text-warning-text ring-warning-border",
  // A deadline that is simply in the future is information, not a state to act
  // on, so it stays neutral rather than taking a colour of its own.
  scheduled: "bg-canvas text-ink-muted ring-border",
};

export function DueDate({ value }: { value: Date | null }) {
  if (!value) return null;
  const info = dueDateInfo(value);
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${URGENCY_STYLES[info.urgency]}`}
    >
      {info.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Layout and structure
// ---------------------------------------------------------------------------

export function Avatar({ name }: { name: string }) {
  // First letter of the first two words: "Test Manager" -> TM.
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();

  return (
    <span
      aria-hidden
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-border text-xs font-semibold text-ink-muted"
    >
      {initials}
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-sm text-ink-muted transition-colors hover:text-ink"
    >
      <span aria-hidden>←</span>
      {children}
    </Link>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <div className="mt-1 text-sm text-ink-muted">{description}</div>}
      </div>
      {action}
    </div>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-border bg-surface shadow-sm ${className}`}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-muted/60 px-5 py-3">
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

// Rows share one hover treatment so lists feel clickable where they are.
export const rowClass = "px-5 py-4 transition-colors hover:bg-surface-muted";

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-10 text-center text-sm text-ink-muted">{children}</p>;
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

const ALERT_STYLES = {
  error: "border-destructive-border bg-destructive-soft text-destructive-text",
  warning: "border-warning-border bg-warning-soft text-warning-text",
  info: "border-border bg-surface text-ink",
} as const;

export function Alert({
  tone = "error",
  children,
  action,
}: {
  tone?: keyof typeof ALERT_STYLES;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={`mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${ALERT_STYLES[tone]}`}
    >
      <span>{children}</span>
      {action}
    </div>
  );
}

export function StatTile({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: number;
  tone?: "neutral" | "warning" | "danger";
}) {
  // A zero is never a problem, whatever the tile is counting — colouring it
  // red would put alarm on the one state that needs no attention.
  const isAlarming = value > 0 && tone !== "neutral";
  const valueStyle = !isAlarming
    ? "text-ink"
    : tone === "danger"
      ? "text-destructive-text"
      : "text-warning-text";

  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-sm">
      <p className={`text-2xl font-semibold tabular-nums ${valueStyle}`}>{value}</p>
      <p className="mt-1 text-xs leading-tight text-ink-muted">{label}</p>
    </div>
  );
}

export function ProgressBar({ percent }: { percent: number }) {
  return (
    <div className="flex items-center gap-2">
      <div
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-28 overflow-hidden rounded-full bg-border"
      >
        <div
          // Finished work reads as finished; anything in flight stays
          // achromatic so a half-done bar is not mistaken for a warning.
          className={`h-full rounded-full transition-all ${percent === 100 ? "bg-success" : "bg-primary"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="w-8 text-right text-xs font-medium text-ink-muted tabular-nums">
        {percent}%
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

const BUTTON_VARIANTS = {
  primary: "bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover",
  secondary: "border border-border-strong bg-surface text-ink shadow-sm hover:bg-surface-muted",
  ghost: "text-ink-muted hover:bg-surface-muted hover:text-ink",
} as const;

type ButtonVariant = keyof typeof BUTTON_VARIANTS;

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  return (
    <button {...props} className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${className}`}>
      {children}
    </button>
  );
}

// A link that has to look like a button — "Add client", "New assignment".
// Kept here so the two never drift apart.
export function LinkButton({
  href,
  children,
  variant = "primary",
}: {
  href: string;
  children: React.ReactNode;
  variant?: ButtonVariant;
}) {
  return (
    <Link href={href} className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]}`}>
      {children}
    </Link>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{label}</span>
      {children}
    </label>
  );
}

// The focus ring is the primary colour at low opacity rather than a token of
// its own: it has no independent meaning, it is "the action colour, softened".
export const inputClass =
  "rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-ink shadow-sm transition-colors outline-none placeholder:text-ink-subtle focus:border-primary focus:ring-2 focus:ring-primary/15 disabled:bg-surface-muted disabled:text-ink-muted";
