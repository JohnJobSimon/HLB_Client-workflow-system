// Shared presentational primitives. Deliberately small and prop-driven —
// enough to keep pages visually consistent without pulling in a UI library.
//
// The rule these follow: a page should never hand-roll a card, a banner or a
// status colour. Every one of those existed as copy-pasted class strings
// before, and they had already drifted apart by a shade or a padding step.
import Link from "next/link";
import { dueDateInfo, type DueDateUrgency } from "@/lib/due-date";

const STATUS_STYLES: Record<string, string> = {
  // stage statuses
  pending: "bg-slate-100 text-slate-600 ring-slate-200",
  in_progress: "bg-blue-50 text-blue-700 ring-blue-200",
  completed: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  // document statuses
  missing: "bg-rose-50 text-rose-700 ring-rose-200",
  requested: "bg-amber-50 text-amber-700 ring-amber-200",
  received: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  under_review: "bg-blue-50 text-blue-700 ring-blue-200",
  // priority / onboarding
  urgent: "bg-rose-50 text-rose-700 ring-rose-200",
  normal: "bg-slate-100 text-slate-600 ring-slate-200",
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
  overdue: "bg-rose-50 text-rose-700 ring-rose-200",
  due_soon: "bg-amber-50 text-amber-700 ring-amber-200",
  scheduled: "bg-slate-50 text-slate-500 ring-slate-200",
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
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-600"
    >
      {initials}
    </span>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1 text-sm text-slate-500 transition-colors hover:text-slate-900"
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
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <div className="mt-1 text-sm text-slate-500">{description}</div>}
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
      className={`overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}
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
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/60 px-5 py-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

// Rows share one hover treatment so lists feel clickable where they are.
export const rowClass = "px-5 py-4 transition-colors hover:bg-slate-50";

export function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-10 text-center text-sm text-slate-500">{children}</p>;
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

const ALERT_STYLES = {
  error: "border-rose-200 bg-rose-50 text-rose-800",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-slate-200 bg-white text-slate-700",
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
    ? "text-slate-900"
    : tone === "danger"
      ? "text-rose-600"
      : "text-amber-600";

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <p className={`text-2xl font-semibold tabular-nums ${valueStyle}`}>{value}</p>
      <p className="mt-1 text-xs leading-tight text-slate-500">{label}</p>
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
        className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200"
      >
        <div
          // Finished work reads as finished; anything in flight stays neutral
          // so a half-done bar is not mistaken for a warning.
          className={`h-full rounded-full transition-all ${percent === 100 ? "bg-emerald-500" : "bg-indigo-500"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="w-8 text-right text-xs font-medium text-slate-500 tabular-nums">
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
  primary: "bg-indigo-600 text-white shadow-sm hover:bg-indigo-700",
  secondary: "border border-slate-300 bg-white text-slate-700 shadow-sm hover:bg-slate-50",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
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
      <span className="text-sm font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

export const inputClass =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition-colors outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:bg-slate-50 disabled:text-slate-500";
