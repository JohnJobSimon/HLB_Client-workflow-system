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

// The check whose absence let a real bug ship.
//
// Everything else here tests OUR routes with parameters WE chose. Nothing
// tested the shape Supabase actually sends, and the answer turned out to be a
// third shape neither /auth/confirm branch handled: the default email templates
// verify the token at Supabase and hand the session back in the URL *fragment*,
// which a server route can never see. Invitations and every password reset
// landed on "that link has expired".
//
// So this mints the real links and follows them, asserting two things that
// together keep the flow working:
//   1. Supabase's redirect lands on a route that runs in the BROWSER, because
//      only the browser can read a fragment.
//   2. That route is publicly reachable, or the proxy would bounce a visitor
//      who by definition has no session yet.
async function checkEmailLinksLandSomewhereThatCanHandleThem() {
  console.log("\nEmailed links land on a route that can actually read them");

  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  const { prisma } = await import("../src/lib/prisma");
  const probeEmail = "auth-flow-probe@gmail.com";

  try {
    const manager = await prisma.user.findFirstOrThrow({
      where: { role: "manager", deletedAt: null },
      select: { id: true, divisionId: true, email: true },
    });

    const cases: { label: string; link: string | null; expectedPath: string }[] = [];

    const invite = await admin.auth.admin.generateLink({
      type: "invite",
      email: probeEmail,
      options: {
        redirectTo: `${BASE_URL}/auth/callback`,
        data: {
          name: "Auth Flow Probe",
          role: "employee",
          division_id: manager.divisionId,
          invited_by: manager.id,
        },
      },
    });
    cases.push({
      label: "invitation",
      link: invite.data?.properties?.action_link ?? null,
      expectedPath: "/auth/callback",
    });

    const recovery = await admin.auth.admin.generateLink({
      type: "recovery",
      email: manager.email,
      options: { redirectTo: `${BASE_URL}/auth/callback?next=/reset-password` },
    });
    cases.push({
      label: "password reset",
      link: recovery.data?.properties?.action_link ?? null,
      expectedPath: "/auth/callback",
    });

    for (const { label, link, expectedPath } of cases) {
      if (!link) {
        assert(false, `${label}: could not mint a link`, "generateLink returned nothing");
        continue;
      }

      const response = await fetch(link, { redirect: "manual" });
      const location = response.headers.get("location") ?? "";
      const target = new URL(location);
      const fragment = new URLSearchParams(target.hash.replace(/^#/, ""));
      const carriesTokensInFragment = fragment.has("access_token");
      const carriesTokensInQuery =
        target.searchParams.has("token_hash") || target.searchParams.has("code");

      assert(
        target.pathname === expectedPath,
        `${label} redirects to ${expectedPath}`,
        `${target.pathname}`,
      );

      // Documents which flow this project is actually on, and fails loudly if
      // Supabase is reconfigured onto another one — because the destination
      // must be able to handle whichever it is.
      assert(
        carriesTokensInFragment || carriesTokensInQuery,
        `${label} carries a credential we can act on`,
        carriesTokensInFragment ? "in the URL fragment (implicit flow)" : "in the query string",
      );

      // The fragment case is the one that broke. A server route cannot read it,
      // so the destination has to be a page the browser executes.
      if (carriesTokensInFragment) {
        const html = await (await fetch(`${BASE_URL}${expectedPath}`)).text();
        assert(
          html.includes("Verifying your link") || html.includes("Signing you in"),
          `${label}: ${expectedPath} renders the browser-side handler`,
          "client page served",
        );
      }
    }

    // Reachable without a session — a visitor arriving from their inbox has none.
    const status = (await fetch(`${BASE_URL}/auth/callback`, { redirect: "manual" })).status;
    assert(status === 200, "/auth/callback is reachable signed out", `${status}`);

    // Everything above mints its own links, so on its own it would still pass if
    // the APP were pointed back at the server route. This is the assertion that
    // actually pins the regression: no code path may send an emailed link to
    // /auth/confirm, because that route cannot read a fragment.
    const { readFileSync, readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");

    const sources: string[] = [];
    (function walk(dir: string) {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry)) sources.push(full);
      }
    })("src");

    const offenders = sources.filter((file) => {
      const text = readFileSync(file, "utf8");
      return /redirectTo:\s*`[^`]*\/auth\/confirm/.test(text);
    });

    assert(
      offenders.length === 0,
      "no redirectTo in src/ still points at /auth/confirm",
      offenders.length ? offenders.join(", ") : "none",
    );

    const pointingAtCallback = sources.filter((file) =>
      /redirectTo:\s*`[^`]*\/auth\/callback/.test(readFileSync(file, "utf8")),
    );
    assert(
      pointingAtCallback.length >= 2,
      "CONTROL: redirectTo -> /auth/callback found in the invite and reset paths",
      `${pointingAtCallback.length} files`,
    );
  } finally {
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
    for (const user of list.users.filter((u) => u.email === probeEmail)) {
      await admin.auth.admin.deleteUser(user.id);
    }
    await prisma.user.deleteMany({ where: { email: probeEmail } });
    await prisma.$disconnect();
  }
}

async function main() {
  ({ safeInternalPath } = await import("../src/lib/site-url"));

  console.log(`Auth flow checks against ${BASE_URL}`);

  await checkPublicPaths();
  await checkConfirmRoute();
  checkNextParameterCannotLeaveTheSite();
  await checkSecurityHeaders();
  await checkRobotsDisallowsEverything();
  await checkEmailLinksLandSomewhereThatCanHandleThem();

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
