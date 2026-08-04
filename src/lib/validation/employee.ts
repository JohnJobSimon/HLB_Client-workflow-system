// Server-side validation for employee management — never trust client input.
//
// Two things here are load-bearing beyond ordinary form checking:
//
//   role      Bounded to the three enum values. This is the field an attacker
//             would target to promote themselves, so it is never taken as a
//             free string and never trusted from a form even after this — the
//             database policy and the self-edit trigger are what actually stop
//             a promotion (see the 20260804120000 migration).
//
//   email     Lowercased and trimmed here, once, so "A@x.com" and "a@x.com"
//             cannot become two accounts. Supabase treats addresses
//             case-insensitively; the duplicate check in the invite action
//             compares against this normalised form, so the two agree.
import { z } from "zod";

export const employeeIdSchema = z.uuid("Invalid employee");

export const ROLE_VALUES = ["employee", "supervisor", "manager"] as const;
export const STATUS_VALUES = ["invited", "active", "suspended"] as const;

export const inviteEmployeeSchema = z.object({
  name: z.string().trim().min(1, "Full name is required").max(200),
  email: z
    .email("Enter a valid email address")
    .trim()
    .toLowerCase()
    .max(255, "That email address is too long"),
  role: z.enum(ROLE_VALUES, { message: "Choose a role" }),
  divisionId: z.uuid("Choose a division"),
  // Optional and deliberately unvalidated beyond a length cap: this is an
  // internal directory field for a firm with international staff, and a regex
  // that rejects a legitimate country format is worse than storing a string
  // nobody parses.
  phone: z.string().trim().max(50, "That phone number is too long").optional().or(z.literal("")),
});

export type InviteEmployeeInput = z.infer<typeof inviteEmployeeSchema>;

// The list page's controls. Everything is optional — an absent filter means "no
// filter", not an error — and unknown values are dropped rather than rejected,
// because these arrive as URL search params where a stale bookmark or a
// hand-edited query string is an ordinary event, not an attack to report.
export const employeeFiltersSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  divisionId: z.uuid().optional().catch(undefined),
  role: z.enum(ROLE_VALUES).optional().catch(undefined),
  status: z.enum(STATUS_VALUES).optional().catch(undefined),
  sort: z.enum(["name", "joined"]).default("name").catch("name"),
  direction: z.enum(["asc", "desc"]).default("asc").catch("asc"),
});

export type EmployeeFilters = z.infer<typeof employeeFiltersSchema>;
