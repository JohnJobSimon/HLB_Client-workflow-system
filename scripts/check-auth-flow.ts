// Checks the signed-out auth routes added with the password reset flow, against
// a running dev server.
//
// What has to hold:
//   1. /forgot-password is reachable without a session, because someone who has
//      forgotten their password has no session to arrive with. /login too, as
//      the control that says the proxy is not simply letting everything past.
//   2. /reset-password is NOT reachable without one. It is the page that sets a
//      password; a stranger must never render it.
//   3. /auth/confirm refuses a token it cannot verify, and says so by sending
//      the visitor somewhere they can request a fresh link.
//   4. The `next` parameter on /auth/confirm cannot be turned into an open
//      redirect. This is the one that has already been wrong once: rejecting a
//      leading "//" is not enough, because the URL parser treats a backslash as
//      a slash for http(s) URLs, so `/\evil.example` resolved to
//      http://evil.example/. The payload list below is the regression test.
//   5. Every response carries the security headers, including on the routes
//      added last — a header set in next.config.ts is easy to believe and cheap
//      to confirm.
//
// Requires the dev server running (BASE_URL, default http://localhost:3000).
//
// Run: npx tsx scripts/check-auth-flow.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

type SiteUrlModule = typeof import("../src/lib/site-url");
let safeInternalPath: SiteUrlModule["safeInternalPath"];

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

// Redirects are the answer here, not something to follow through to a page.
async function head(path: string) {
  const response = await fetch(`${BASE_URL}${path}`, { redirect: "manual" });
  return { status: response.status, location: response.headers.get("location"), response };
}

async function checkPublicPaths() {
  console.log("\nWho can reach what without a session");

  for (const path of ["/login", "/forgot-password"]) {
    const { status } = await head(path);
    assert(status === 200, `${path} is reachable`, `status = ${status}`);
  }

  const reset = await head("/reset-password");
  assert(
    reset.status === 307 && (reset.location ?? "").includes("/login"),
    "/reset-password is not",
    `status = ${reset.status}, location = ${reset.location}`,
  );
}

async function checkConfirmRoute() {
  console.log("\n/auth/confirm refuses what it cannot verify");

  const cases: [string, string][] = [
    ["a token that does not verify", "?token_hash=not-a-real-token&type=recovery"],
    ["a type it does not recognise", "?token_hash=whatever&type=nonsense"],
    ["no token at all", ""],
  ];

  for (const [description, query] of cases) {
    const { status, location } = await head(`/auth/confirm${query}`);
    assert(
      status === 307 && (location ?? "").includes("/forgot-password?error=expired"),
      description,
      `status = ${status}, location = ${location}`,
    );
  }
}

// Tested at the function rather than over HTTP, because reaching the redirect
// itself needs a token that verifies — and a test that cannot get past the
// token check would pass no matter how broken this was.
function checkNextParameterCannotLeaveTheSite() {
  console.log("\nThe `next` parameter cannot leave this origin");

  const hostile = [
    "//evil.example",
    "/\\evil.example",
    "/\\/evil.example",
    "/\t/evil.example",
    "/\n//evil.example",
    "https://evil.example",
    "http:evil.example",
    "dashboard",
    null,
  ];

  for (const candidate of hostile) {
    const resolved = safeInternalPath(candidate, "/dashboard");
    const landsHere = new URL(resolved, "http://internal.invalid").origin === "http://internal.invalid";

    assert(
      resolved === "/dashboard" && landsHere,
      `rejected ${JSON.stringify(candidate)}`,
      `-> ${JSON.stringify(resolved)}`,
    );
  }

  // The control: a legitimate path must still survive, or the assertions above
  // would pass for a function that refuses everything and breaks the flow.
  for (const [candidate, expected] of [
    ["/reset-password", "/reset-password"],
    ["/reset-password?from=email", "/reset-password?from=email"],
  ] as const) {
    const resolved = safeInternalPath(candidate, "/dashboard");
    assert(resolved === expected, `allowed ${JSON.stringify(candidate)} (control)`, `-> ${resolved}`);
  }
}

async function checkSecurityHeaders() {
  console.log("\nSecurity headers are present on the new routes");

  const expected: [string, RegExp][] = [
    ["x-frame-options", /^DENY$/i],
    ["x-content-type-options", /^nosniff$/i],
    ["referrer-policy", /strict-origin-when-cross-origin/i],
    ["strict-transport-security", /max-age=31536000/i],
    ["x-robots-tag", /noindex/i],
    ["content-security-policy", /frame-ancestors 'none'/i],
    ["content-security-policy-report-only", /connect-src/i],
  ];

  for (const path of ["/login", "/forgot-password", "/robots.txt"]) {
    const { response } = await head(path);
    const missing = expected.filter(([name, pattern]) => !pattern.test(response.headers.get(name) ?? ""));

    assert(
      missing.length === 0,
      `${path} carries all ${expected.length}`,
      missing.length === 0 ? "all present" : `missing: ${missing.map(([name]) => name).join(", ")}`,
    );
  }
}

async function checkRobotsDisallowsEverything() {
  console.log("\nrobots.txt tells crawlers to stay out");

  const response = await fetch(`${BASE_URL}/robots.txt`, { redirect: "manual" });
  const body = await response.text();

  assert(
    response.status === 200 && /disallow:\s*\/\s*$/im.test(body),
    "served without a login redirect, disallowing /",
    `status = ${response.status}, body = ${JSON.stringify(body.trim())}`,
  );
}

async function main() {
  ({ safeInternalPath } = await import("../src/lib/site-url"));

  console.log(`Auth flow checks against ${BASE_URL}`);

  await checkPublicPaths();
  await checkConfirmRoute();
  checkNextParameterCannotLeaveTheSite();
  await checkSecurityHeaders();
  await checkRobotsDisallowsEverything();

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
