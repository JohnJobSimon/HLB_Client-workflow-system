"use client";

// The "Invite employee" modal.
//
// Built on the native <dialog> element rather than a hand-rolled overlay,
// because showModal() brings four behaviours for free that are tedious and easy
// to get subtly wrong by hand: focus is trapped inside the dialog, the rest of
// the page becomes inert to a screen reader, Escape closes it, and the backdrop
// is a real pseudo-element rather than a div that has to be kept in z-order.
//
// A client component because a modal is state — whether it is open — and
// because the submit button has to be able to disable itself while the
// invitation is in flight. The form still posts to a server action; nothing
// about the submission is client-side.
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { LoaderCircle, Send, UserPlus, X } from "lucide-react";
import { Button, Field, inputClass } from "@/components/ui";
import { ROLE_VALUES } from "@/lib/validation/employee";

interface DivisionOption {
  id: string;
  name: string;
}

// Split out so useFormStatus() can read the parent form's pending state — the
// hook only reports on a form *above* the component calling it.
function SubmitButton() {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" disabled={pending}>
      {pending ? (
        <>
          <LoaderCircle aria-hidden className="animate-spin" />
          Sending…
        </>
      ) : (
        <>
          <Send />
          Send invitation
        </>
      )}
    </Button>
  );
}

export function InviteEmployeeDialog({
  action,
  divisions,
  defaultDivisionId,
  disabledReason,
}: {
  action: (formData: FormData) => Promise<void>;
  divisions: DivisionOption[];
  defaultDivisionId: string;
  disabledReason?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  // showModal() cannot be set declaratively, so the open state is mirrored onto
  // the element here. Doing it in an effect (rather than in the click handler)
  // keeps one source of truth — the element always follows the state, including
  // when the state is changed by the native close event below.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        disabled={Boolean(disabledReason)}
        title={disabledReason}
      >
        <UserPlus />
        Invite employee
      </Button>

      <dialog
        ref={dialogRef}
        // Escape and backdrop-click both fire this, so the state cannot get out
        // of step with what is on screen.
        onClose={() => setOpen(false)}
        onClick={(event) => {
          // The dialog element itself is the backdrop area; a click that lands
          // on it rather than on the card inside means "outside".
          if (event.target === dialogRef.current) {
            setOpen(false);
          }
        }}
        className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-surface p-0 shadow-lg backdrop:bg-ink/40"
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-6 py-4">
          <h2 className="text-base font-semibold text-ink">Invite an employee</h2>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="rounded-md p-1 text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>

        <form action={action} className="flex flex-col gap-5 p-6">
          <Field label="Full name">
            <input name="name" required maxLength={200} autoComplete="off" className={inputClass} />
          </Field>

          <Field label="Email">
            <input
              type="email"
              name="email"
              required
              maxLength={255}
              autoComplete="off"
              className={inputClass}
            />
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Role">
              <select name="role" defaultValue="employee" className={inputClass}>
                {ROLE_VALUES.map((role) => (
                  <option key={role} value={role} className="capitalize">
                    {role.charAt(0).toUpperCase() + role.slice(1)}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Division">
              {/* Only the inviter's own division is offered. The server refuses
                  anything else and so does the database trigger, so this is the
                  courtesy layer of three, not the rule. */}
              <select name="divisionId" defaultValue={defaultDivisionId} className={inputClass}>
                {divisions.map((division) => (
                  <option key={division.id} value={division.id}>
                    {division.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Phone (optional)">
            <input name="phone" maxLength={50} autoComplete="off" className={inputClass} />
          </Field>

          <p className="-mt-1 text-xs text-ink-muted">
            They will receive an email inviting them to set their own password. Their account stays
            marked <span className="font-medium text-ink">invited</span> until they sign in for the
            first time.
          </p>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <SubmitButton />
          </div>
        </form>
      </dialog>
    </>
  );
}
