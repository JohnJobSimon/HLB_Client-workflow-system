"use client";

// The per-row Actions menu.
//
// A client component for three reasons, all of them state: the menu opens and
// closes, the destructive items ask for confirmation first, and every item has
// to disable itself while its own request is in flight. The work itself is done
// by server actions passed in as props — this file decides nothing about
// permissions and knows nothing about Supabase.
//
// Which items appear is decided by the *server* (see the page) and passed in as
// a list. Hiding an item is presentation only: every action re-checks the same
// rules for itself, because a hidden button is not a permission.
import { useEffect, useId, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  Ban,
  CircleCheck,
  Eye,
  KeyRound,
  LoaderCircle,
  MailCheck,
  MoreHorizontal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";

export type EmployeeActionKey =
  | "resend"
  | "suspend"
  | "reactivate"
  | "reset"
  | "remove";

const ACTION_META: Record<
  EmployeeActionKey,
  { label: string; icon: LucideIcon; confirm?: (name: string) => string; destructive?: boolean }
> = {
  resend: { label: "Resend invitation", icon: MailCheck },
  reset: {
    label: "Send password reset",
    icon: KeyRound,
    confirm: (name) => `Send ${name} a link to reset their password?`,
  },
  suspend: {
    label: "Suspend account",
    icon: Ban,
    confirm: (name) =>
      `Suspend ${name}? They will be signed out and cannot sign in again until reactivated.`,
    destructive: true,
  },
  reactivate: { label: "Reactivate account", icon: CircleCheck },
  remove: {
    label: "Remove employee",
    icon: Trash2,
    confirm: (name) =>
      `Remove ${name}? Their account is disabled and they disappear from every list. Work they have already completed stays on record.`,
    destructive: true,
  },
};

// One <form> per item. Each is its own submission, so useFormStatus() reports
// on exactly the item that was pressed rather than the whole menu.
function ActionItem({
  action,
  employeeId,
  employeeName,
  actionKey,
  onDone,
}: {
  action: (employeeId: string) => Promise<void>;
  employeeId: string;
  employeeName: string;
  actionKey: EmployeeActionKey;
  onDone: () => void;
}) {
  const meta = ACTION_META[actionKey];
  const Icon = meta.icon;

  return (
    <form
      action={action.bind(null, employeeId)}
      onSubmit={(event) => {
        // window.confirm is deliberate rather than a second bespoke modal: it
        // cannot be missed, it cannot be styled into something that looks
        // dismissible, and it is already what the trash purge uses.
        if (meta.confirm && !window.confirm(meta.confirm(employeeName))) {
          event.preventDefault();
          return;
        }
        onDone();
      }}
    >
      <ActionButton label={meta.label} Icon={Icon} destructive={meta.destructive} />
    </form>
  );
}

function ActionButton({
  label,
  Icon,
  destructive,
}: {
  label: string;
  Icon: LucideIcon;
  destructive?: boolean;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={pending}
      className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors disabled:opacity-60 ${
        destructive
          ? "text-destructive-text hover:bg-destructive-soft"
          : "text-ink hover:bg-surface-muted"
      }`}
    >
      {pending ? (
        <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
      ) : (
        <Icon aria-hidden className="size-4 shrink-0" />
      )}
      {label}
    </button>
  );
}

export function EmployeeActions({
  employeeId,
  employeeName,
  available,
  actions,
}: {
  employeeId: string;
  employeeName: string;
  available: EmployeeActionKey[];
  actions: Record<EmployeeActionKey, (employeeId: string) => Promise<void>>;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // Close on an outside click or Escape. Without both, a menu left open behind
  // a click elsewhere on the page is the usual dropdown bug.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative flex justify-end">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Actions for ${employeeName}`}
        className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          className="absolute top-full right-0 z-20 mt-1 w-60 overflow-hidden rounded-lg border border-border bg-surface py-1 shadow-lg"
        >
          <Link
            href={`/employees/${employeeId}`}
            role="menuitem"
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface-muted"
          >
            <Eye aria-hidden className="size-4 shrink-0" />
            View details
          </Link>

          {available.map((key) => (
            <ActionItem
              key={key}
              actionKey={key}
              action={actions[key]}
              employeeId={employeeId}
              employeeName={employeeName}
              onDone={() => setOpen(false)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
