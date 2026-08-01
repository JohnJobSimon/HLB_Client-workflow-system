// Turns a due date into the thing every view actually needs: how urgent it is.
//
// Stage 3 asks for priority/urgency to be surfaced clearly, and "urgent" has
// two independent sources — the priority flag a manager sets, and the deadline
// itself passing. This covers the second one so overdue looks the same on every
// page instead of each view re-deciding.
//
// TIMEZONE — the part that makes this file non-trivial.
//
// The firm works in the UAE, so "today" must mean today in Asia/Dubai (UTC+4),
// not wherever the server happens to run. This originally compared calendar
// days via getFullYear()/getMonth()/getDate(), which are SERVER-LOCAL: correct
// on a laptop set to Asia/Dubai, wrong on Vercel, which runs UTC. Because the
// Dubai day starts four hours before the UTC day, every deadline read one day
// less late for the first four hours of each Gulf morning — an assignment that
// became overdue at midnight in Dubai still showed "Due today" until 04:00, and
// on its actual due date it showed "Due in 1 day".
//
// Two different zones are used below, deliberately:
//
//   * The DUE DATE is read in UTC. Due dates are written by createAssignment as
//     `new Date("YYYY-MM-DD")`, which the ECMAScript spec parses as UTC
//     midnight regardless of server timezone, into a `timestamp` column with no
//     zone. So the stored instant IS the intended calendar day at UTC midnight,
//     and its UTC date components are that day. Reading it in any other zone
//     would shift it.
//
//   * TODAY is read in Asia/Dubai, because that is the working day the firm is
//     actually in.
//
// Comparison is at day granularity: a VAT return due today is not overdue at
// 09:00 and overdue at 18:00.

export type DueDateUrgency = "overdue" | "due_soon" | "scheduled";

const FIRM_TIME_ZONE = "Asia/Dubai";

// Within a week is "due soon" — the firm's deadlines are monthly/quarterly, so
// a week is roughly the point where something needs attention this week.
const DUE_SOON_DAYS = 7;

// en-CA renders as YYYY-MM-DD, which sorts and parses without ambiguity.
const firmDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: FIRM_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const storedDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Shown to users. Fixed to the stored (UTC) day for the same reason as above,
// and to en-GB day/month/year, which is what the UAE reads.
const displayFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

// The value a <input type="date"> expects, which is the same YYYY-MM-DD the
// form posts back. It lives here rather than at the form because it has to be
// read in UTC for the reason set out above — a due date's stored instant IS its
// calendar day at UTC midnight, so formatting it in any other zone would offer
// the wrong day in the picker and silently shift the deadline on save.
export function toDateInputValue(dueDate: Date): string {
  return storedDayFormat.format(dueDate);
}

export interface DueDateInfo {
  urgency: DueDateUrgency;
  /** Positive when overdue, negative when still in the future. */
  daysLate: number;
  label: string;
}

// Days since the epoch for a YYYY-MM-DD string. Going through Date.UTC keeps
// this arithmetic free of any zone or daylight-saving offset — the UAE has no
// DST, but the server's own zone might.
function toDayNumber(isoDay: string): number {
  const [year, month, day] = isoDay.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

export function dueDateInfo(dueDate: Date, now: Date = new Date()): DueDateInfo {
  const dueDay = toDayNumber(storedDayFormat.format(dueDate));
  const today = toDayNumber(firmDayFormat.format(now));
  const daysLate = today - dueDay;
  const formatted = displayFormat.format(dueDate);

  if (daysLate > 0) {
    return {
      urgency: "overdue",
      daysLate,
      label: `Overdue by ${daysLate} ${daysLate === 1 ? "day" : "days"}`,
    };
  }

  if (daysLate === 0) {
    return { urgency: "due_soon", daysLate, label: "Due today" };
  }

  const daysRemaining = -daysLate;

  if (daysRemaining === 1) {
    return { urgency: "due_soon", daysLate, label: "Due tomorrow" };
  }

  if (daysRemaining <= DUE_SOON_DAYS) {
    return { urgency: "due_soon", daysLate, label: `Due in ${daysRemaining} days · ${formatted}` };
  }

  return { urgency: "scheduled", daysLate, label: `Due ${formatted}` };
}
