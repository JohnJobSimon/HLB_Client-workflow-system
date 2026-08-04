"use client";

// Search, filter and sort controls for the employee list.
//
// A plain GET form, so the whole state of the list lives in the URL: a filtered
// view can be bookmarked, shared and reloaded, and the back button does what it
// should. The server reads those params and does the filtering — nothing here
// touches the rows.
//
// It is a client component only so the selects apply on change instead of
// needing a separate "Apply" press. The search box keeps the ordinary
// submit-on-Enter behaviour, matching the client list; auto-submitting on every
// keystroke would fire a request per character.
import { useRef } from "react";
import { Search } from "lucide-react";
import { inputClass } from "@/components/ui";
import { ROLE_VALUES, STATUS_VALUES } from "@/lib/validation/employee";

interface DivisionOption {
  id: string;
  name: string;
}

const SORT_OPTIONS = [
  { value: "name:asc", label: "Name (A–Z)" },
  { value: "name:desc", label: "Name (Z–A)" },
  { value: "joined:desc", label: "Newest first" },
  { value: "joined:asc", label: "Oldest first" },
];

export function EmployeeFilterBar({
  divisions,
  current,
}: {
  divisions: DivisionOption[];
  current: {
    q?: string;
    divisionId?: string;
    role?: string;
    status?: string;
    sort: string;
    direction: string;
  };
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const submit = () => formRef.current?.requestSubmit();

  // Sort and direction are one control to a reader ("Newest first") but two
  // params to the server, so the pair travels as one value and is split on
  // submit by the hidden inputs below being set from it.
  const sortValue = `${current.sort}:${current.direction}`;

  return (
    <form ref={formRef} className="mb-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
      <label className="flex flex-1 flex-col gap-1.5 sm:min-w-64">
        <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">Search</span>
        <span className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-subtle"
          />
          <input
            type="search"
            name="q"
            defaultValue={current.q ?? ""}
            placeholder="Name or email…"
            aria-label="Search employees"
            className={`w-full pl-9 ${inputClass}`}
          />
        </span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">Division</span>
        <select
          name="divisionId"
          defaultValue={current.divisionId ?? ""}
          onChange={submit}
          className={inputClass}
        >
          <option value="">All divisions</option>
          {divisions.map((division) => (
            <option key={division.id} value={division.id}>
              {division.name}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">Role</span>
        <select name="role" defaultValue={current.role ?? ""} onChange={submit} className={inputClass}>
          <option value="">All roles</option>
          {ROLE_VALUES.map((role) => (
            <option key={role} value={role}>
              {role.charAt(0).toUpperCase() + role.slice(1)}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">Status</span>
        <select
          name="status"
          defaultValue={current.status ?? ""}
          onChange={submit}
          className={inputClass}
        >
          <option value="">All statuses</option>
          {STATUS_VALUES.map((status) => (
            <option key={status} value={status}>
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium tracking-wide text-ink-muted uppercase">Sort</span>
        <select
          defaultValue={sortValue}
          onChange={(event) => {
            const [sort, direction] = event.currentTarget.value.split(":");
            const form = formRef.current;
            if (!form) return;
            (form.elements.namedItem("sort") as HTMLInputElement).value = sort;
            (form.elements.namedItem("direction") as HTMLInputElement).value = direction;
            submit();
          }}
          className={inputClass}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <input type="hidden" name="sort" defaultValue={current.sort} />
      <input type="hidden" name="direction" defaultValue={current.direction} />

      {/* Keeps the form usable with JavaScript unavailable — the selects above
          would then simply not auto-apply. */}
      <noscript>
        <button type="submit" className={inputClass}>
          Apply
        </button>
      </noscript>
    </form>
  );
}
