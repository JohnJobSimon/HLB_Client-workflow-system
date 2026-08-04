// Where it is safe to send someone after an emailed link has been verified.
//
// Split out of site-url.ts because that module imports next/headers, which
// cannot be pulled into a Client Component — and /auth/callback has to run this
// check in the browser, since the tokens it handles arrive in the URL fragment
// and the server never sees them.
//
// Only a path within this app is acceptable: anything that resolves to another
// origin would turn the callback into an open redirect that borrows this
// domain's credibility — and does so at the exact moment the visitor is
// expecting to be asked for a new password.
//
// The check is "parse it and see where it lands", not a list of forbidden
// prefixes, because the list is never complete. Written the obvious way —
// reject a leading "//" — this still let `/\evil.example` through, and
// `new URL("/\\evil.example", origin)` is `http://evil.example/`: the WHATWG
// parser treats a backslash as a slash for http(s) URLs. Tab and newline are
// stripped before parsing, so they smuggle the same payload past a naive test.
// Resolving against a throwaway origin and insisting the origin came back
// unchanged uses the parser as the authority instead of trying to out-guess it.
const PROBE_ORIGIN = "http://internal.invalid";

export function safeInternalPath(candidate: string | null, fallback: string): string {
  if (!candidate || !candidate.startsWith("/")) {
    return fallback;
  }

  try {
    const resolved = new URL(candidate, PROBE_ORIGIN);

    if (resolved.origin !== PROBE_ORIGIN) {
      return fallback;
    }

    // Rebuilt from the parsed parts rather than returned as given, so what the
    // caller redirects to is exactly what was just judged safe.
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return fallback;
  }
}
