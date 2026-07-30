import type { NextConfig } from "next";

// Where the browser is allowed to talk to. Everything this app loads is its
// own, except Supabase: the Storage upload goes straight from the browser to
// the Storage API, and the auth client refreshes tokens against it.
const supabaseOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://*.supabase.co";

// Split deliberately into two policies.
//
// ENFORCED: only the directives that cannot break a working page. frame-ancestors
// is the one that matters — without it this app can be framed by any site, and a
// signed-in manager can be tricked into clicking "Delete permanently" on an
// invisible overlay. base-uri and object-src close two classic injection paths,
// and form-action stops an injected form from posting the firm's data offsite.
const enforcedCsp = [
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

// REPORT-ONLY: the policy we want, running where violations appear in the
// browser console instead of breaking the page. It is a staging area, not
// decoration — connect-src alone would surface any attempt to send data to a
// host that is not us or Supabase.
//
// 'unsafe-inline' in script-src is honest rather than aspirational: Next.js
// inlines its hydration bootstrap, so a policy without it would report a
// violation on every page and drown out anything real. Removing it means
// switching to nonces, which needs the proxy to stamp one per request — the
// next step once this policy has been running clean for a while.
const reportOnlyCsp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigin}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  // Belt and braces with frame-ancestors above: the CSP directive supersedes
  // this in modern browsers, and this covers anything that ignores CSP.
  { key: "X-Frame-Options", value: "DENY" },
  // Stops a browser second-guessing Content-Type. Relevant here because users
  // upload arbitrary files and the download route hands back what was stored.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Client ids and document ids sit in these URLs; do not leak the path to
  // anyone this app links out to.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // One year, subdomains included. No `preload`: that is a submission to a
  // browser-baked list and it commits the whole apex domain, which is the
  // firm's decision to make and not reversible on a deploy.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // This is an internal tool holding a client list. It should never appear in a
  // search result, so the instruction is sent on every response and not left to
  // whether a crawler asked for /robots.txt first.
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Content-Security-Policy", value: enforcedCsp },
  { key: "Content-Security-Policy-Report-Only", value: reportOnlyCsp },
];

const nextConfig: NextConfig = {
  // Turns off the floating Next.js dev-tools panel in the corner (route info,
  // bundler settings, and its own light/dark preference — which themes that
  // panel only, never the app). It is development-only and never shipped to
  // production, but it sat on top of the UI and read as part of it.
  // Set this back to `true` to get the route/bundler diagnostics while
  // debugging.
  devIndicators: false,

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
