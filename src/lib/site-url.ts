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

// safeInternalPath moved to ./safe-path so it can also be used from a Client
// Component (/auth/callback reads tokens out of the URL fragment, which only
// the browser can see). Re-exported here so existing importers are unaffected
// and the logic has exactly one home.
export { safeInternalPath } from "./safe-path";
