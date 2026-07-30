// The app's own public origin, used to build the link inside a password reset
// email.
//
// Why this is not simply read off the Host header: that header is attacker
// controlled. A request with `Host: evil.example` would otherwise produce a
// reset link pointing at evil.example, and the victim clicking it would hand
// over a live recovery token. The header is used only as a development
// fallback, where there is no deployment URL to configure and no attacker to
// worry about.
//
// Supabase applies a second, independent check — redirect targets must match
// the allow-list under Authentication → URL Configuration — so getting this
// wrong fails closed (no email link works) rather than open. Both layers are
// wanted: this one decides what we ask for, that one decides what is permitted.
import { headers } from "next/headers";

export async function siteOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;

  if (configured) {
    return configured.replace(/\/+$/, "");
  }

  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? "http";

  return `${protocol}://${host}`;
}

// Where to send someone after a link in an email has been verified. Only a path
// within this app is acceptable: anything that resolves to another origin would
// turn the confirm route into an open redirect that borrows this domain's
// credibility — and does so at the exact moment the visitor is expecting to be
// asked for a new password.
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
