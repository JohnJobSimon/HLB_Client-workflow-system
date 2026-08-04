// Shared presentational primitives. Deliberately small and prop-driven —
// enough to keep pages visually consistent without pulling in a UI library.
//
// The rule these follow: a page should never hand-roll a card, a banner or a
// status colour. Every one of those existed as copy-pasted class strings
// before, and they had already drifted apart by a shade or a padding step.
//
// Colour comes exclusively from the semantic tokens defined in globals.css —
// no file below this one names a hue. See that file for what each token means.
//
// Icons follow the same rule as colour: an icon is chosen for the *meaning*, and
// the same meaning gets the same icon everywhere. They are decorative in every
// use here — each one sits beside text that already says the same thing — so
// they are all aria-hidden and never the only carrier of information. Someone on
// a screen reader loses nothing; someone scanning a list of forty rows gains a
// shape to aim at.
import Link from "next/link";
import {
  ArrowLeft,
  Ban,
  CalendarDays,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock,
  Eye,
  Inbox,
  MailCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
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
  // employee account status. Reusing the existing four families rather than
  // introducing a fifth colour: "invited" is work in flight exactly like
  // in_progress, "active" is the settled good state like completed, and
  // "suspended" is the same wrongness as a missing document.
  invited: "bg-info-soft text-info-text ring-info-border",
  active: "bg-success-soft text-success-text ring-success-border",
  suspended: "bg-destructive-soft text-destructive-text ring-destructive-border",
};

// Paired with STATUS_STYLES above: colour says how urgent, the icon says what
// kind of state. Both are needed — the four status colours repeat across stages,
// documents and priority, so colour alone cannot distinguish "under review" from
// "in progress", and a badge glanced at from across a desk is mostly its shape.
const STATUS_ICONS: Record<string, LucideIcon> = {
  // stage statuses
  pending: Circle,
  in_progress: CircleDashed,
  completed: CircleCheck,
  // document statuses
  missing: CircleAlert,
  requested: Clock, // waiting on someone outside the firm
  received: CircleCheck,
  under_review: Eye,
  // priority / onboarding
  urgent: TriangleAlert,
  normal: Circle,
  // employee account status
  invited: MailCheck, // sent, waiting on them
  active: CircleCheck,
  suspended: Ban,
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
  const Icon = STATUS_ICONS[value] ?? STATUS_ICONS.normal;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${style}`}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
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

const URGENCY_ICONS: Record<DueDateUrgency, LucideIcon> = {
  overdue: TriangleAlert,
  due_soon: Clock,
  scheduled: CalendarDays, // a plain date, not a state to act on
};

export function DueDate({ value }: { value: Date | null }) {
  if (!value) return null;
  const info = dueDateInfo(value);
  const Icon = URGENCY_ICONS[info.urgency];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset ${URGENCY_STYLES[info.urgency]}`}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      {info.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Type scale
// ---------------------------------------------------------------------------
// Four sizes, and nothing between them. Each has exactly one job:
//
//   text-2xl  the page title, and headline numbers (one or two per screen)
//   text-base a card's title, and the primary line of a list row
//   text-sm   body — descriptions, second lines, form labels, table cells
//   text-xs   annotations that must not compete — badges, stat labels, ids
//
// The previous scale ran xl / sm / xs, which put a page title one step above a
// card title and a card title at the same size as the body text under it. Every
// screen therefore read as a flat stack of equally important boxes, and the
// thing you had navigated to was not visibly the subject of the page.
//
// The sizes are written as literals in the primitives below rather than pulled
// out as constants: each one is used in exactly one place, and a constant with a
// single call site hides the value without buying anything.

// ---------------------------------------------------------------------------
// Layout and structure
// ---------------------------------------------------------------------------

// The horizontal inset shared by everything sitting directly inside a Card —
// its header, its rows, its empty state, its footer form, and the outer columns
// of the management table. Exported because a card's contents only line up down
// its left edge if every one of them uses the same value, and that had already
// started to drift: rows and headers agreed on px-5 while the table's edge
// columns and the delete panels each hard-coded their own copy of it.
export const cardInset = "px-6";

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
      <ArrowLeft aria-hidden className="size-4 shrink-0" />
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
    <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <div className="mt-1.5 text-sm text-ink-muted">{description}</div>}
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
    <div
      className={`flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-muted/60 py-4 ${cardInset}`}
    >
      <div>
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

// Rows share one hover treatment so lists feel clickable where they are.
export const rowClass = `${cardInset} py-4 transition-colors hover:bg-surface-muted`;

// The icon defaults to an empty tray because that is what almost every empty
// state here means — a list with nothing in it. Pages pass something else only
// when the emptiness has a more specific shape.
export function EmptyState({
  children,
  icon: Icon = Inbox,
}: {
  children: React.ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className={`flex flex-col items-center gap-2 py-12 text-center ${cardInset}`}>
      <Icon aria-hidden className="size-6 text-ink-subtle" />
      <p className="text-sm text-ink-muted">{children}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

const ALERT_STYLES = {
  error: "border-destructive-border bg-destructive-soft text-destructive-text",
  warning: "border-warning-border bg-warning-soft text-warning-text",
  info: "border-border bg-surface text-ink",
  // Confirmation that something worked — the counterpart to `error`, using the
  // same emerald that means "finished" everywhere else in the app.
  success: "border-success-border bg-success-soft text-success-text",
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
  icon: Icon,
}: {
  label: string;
  value: number;
  tone?: "neutral" | "warning" | "danger";
  icon?: LucideIcon;
}) {
  // A zero is never a problem, whatever the tile is counting — colouring it
  // red would put alarm on the one state that needs no attention.
  const isAlarming = value > 0 && tone !== "neutral";
  const valueStyle = !isAlarming
    ? "text-ink"
    : tone === "danger"
      ? "text-destructive-text"
      : "text-warning-text";
  // The icon's tint follows the same rule as the number: it only takes a status
  // colour when there is actually something to act on.
  const iconStyle = !isAlarming
    ? "bg-surface-muted text-ink-muted"
    : tone === "danger"
      ? "bg-destructive-soft text-destructive-text"
      : "bg-warning-soft text-warning-text";

  return (
    <div className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-4 shadow-sm">
      <div className="min-w-0">
        <p className={`text-2xl font-semibold tracking-tight tabular-nums ${valueStyle}`}>{value}</p>
        {/* Stays at the annotation size even though the tile grew: these labels
            are long ("Documents outstanding") and five tiles share a row, so a
            step up here costs a second line rather than buying legibility. */}
        <p className="mt-1.5 text-xs leading-tight text-ink-muted">{label}</p>
      </div>
      {Icon && (
        <span aria-hidden className={`shrink-0 rounded-lg p-1.5 ${iconStyle}`}>
          <Icon className="size-4" />
        </span>
      )}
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

// Icons are sized here rather than at each call site, so a button never ships
// with an icon a step too large — the mistake that made the old hand-rolled
// class strings drift in the first place.
const BUTTON_BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0";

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

// A textarea is an input that happens to be tall, so it borrows the whole
// treatment above rather than restating it. Only two things differ: a floor on
// the height so an empty one still reads as "write here", and vertical-only
// resizing — dragging one wider than its card is never what someone meant.
export const textareaClass = `${inputClass} min-h-28 resize-y leading-relaxed`;
