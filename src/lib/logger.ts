// Structured server-side logging.
//
// Deliberately just console with a JSON payload: Vercel captures stdout/stderr
// per-request and makes it searchable, so an external logging service would be
// one more moving part for a 15-20 user internal tool to no benefit.
//
// The rule this file exists to enforce: raw errors are logged, never shown.
// A Postgres error text can name tables, columns and RLS policies, so the user
// gets a generic sentence and we keep the detail on the server.

type Fields = Record<string, unknown>;

function emit(level: "info" | "warn" | "error", message: string, fields: Fields) {
  const line = JSON.stringify({ level, message, at: new Date().toISOString(), ...fields });
  if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
}

export function logInfo(message: string, fields: Fields = {}) {
  emit("info", message, fields);
}

export function logWarn(message: string, fields: Fields = {}) {
  emit("warn", message, fields);
}

export function logError(message: string, error: unknown, fields: Fields = {}) {
  emit("error", message, {
    ...fields,
    error: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  });
}
