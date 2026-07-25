"use client";

// Small client island: a <select> that submits its parent form on change, so
// changing a stage/document status takes one interaction instead of two.
// It is colour-coded like a status badge, so the row does not need to show the
// same value twice. Disables itself while the action is in flight.
// Isolated here so the assignment detail page can stay a Server Component.
import { useFormStatus } from "react-dom";
import { statusClass } from "@/components/ui";

export function StatusSelect({
  name,
  defaultValue,
  options,
}: {
  name: string;
  defaultValue: string;
  options: readonly string[];
}) {
  const { pending } = useFormStatus();

  return (
    <select
      // Remount when the saved status changes. React does not re-apply
      // defaultValue to an existing element, so after a successful update the
      // control would otherwise keep displaying the previous selection.
      key={defaultValue}
      name={name}
      defaultValue={defaultValue}
      disabled={pending}
      aria-busy={pending}
      className={`cursor-pointer rounded-full px-2.5 py-1 text-xs font-medium capitalize ring-1 ring-inset outline-none disabled:opacity-60 ${statusClass(defaultValue)}`}
      onChange={(event) => event.currentTarget.form?.requestSubmit()}
    >
      {options.map((option) => (
        <option key={option} value={option} className="bg-white text-slate-900">
          {option.replace(/_/g, " ")}
        </option>
      ))}
    </select>
  );
}
