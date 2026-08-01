// Demonstrates RLS against three real identities rather than reasoning about
// the policies. Everything up to now had been verified with a single user, so
// "employees see only their own work" had never actually been observed failing
// for the right reason.
//
//   Employee A  division 1  — owns the client, assignment and document
//   Employee B  division 1  — same division, no assignment to A's client
//   Employee C  division 2  — different division
//
// Checks run at two layers, because they can fail independently:
//   DB   — withRLS() as each user, i.e. the policies themselves
//   HTTP — a real signed-in session against the running app, i.e. the policies
//          plus the pages, route handlers and the /management role gate
//
// Requires the dev server running (default http://localhost:3117, override with
// BASE_URL). Re-runs the seed first, because it rotates the test passwords.
//
// Run: npx tsx scripts/check-rls-multi-user.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { execFileSync } from "node:child_process";
import { createServerClient } from "@supabase/ssr";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3117";

interface Fixture {
  users: { label: string; email: string; password: string; id: string; divisionName: string }[];
  clientId: string;
  assignmentId: string;
  documentId: string;
}

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

// Signs in for real and returns the cookies @supabase/ssr would have set, so
// the HTTP checks below travel the same path a browser does.
async function signIn(email: string, password: string): Promise<string> {
  const jar = new Map<string, string>();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
      },
    },
  );

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function status(path: string, cookie: string): Promise<number> {
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { cookie },
    redirect: "manual",
  });
  return response.status;
}

async function main() {
  console.log("Seeding test identities…\n");
  const raw = execFileSync("npx", ["tsx", "prisma/seed-rls-test-users.ts"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  // dotenv prints a banner containing braces, so anchor on the last line that
  // begins with "{" at column 0 — the start of the seed's JSON.stringify output.
  const jsonStart = raw.lastIndexOf("\n{");
  const fixture: Fixture = JSON.parse(raw.slice(jsonStart === -1 ? raw.indexOf("{") : jsonStart + 1));
  const [a, b, c] = fixture.users;

  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");

  // ---------------------------------------------------------------- DB layer
  console.log("DATABASE LAYER — withRLS() as each user\n");

  for (const user of [a, b, c]) {
    const isOwner = user.id === a.id;
    const seen = await withRLS(user.id, async (tx) => ({
      client: await tx.client.findUnique({ where: { id: fixture.clientId } }),
      assignment: await tx.assignment.findUnique({ where: { id: fixture.assignmentId } }),
      document: await tx.document.findUnique({ where: { id: fixture.documentId } }),
      stages: await tx.stage.count({ where: { assignmentId: fixture.assignmentId } }),
    }));

    console.log(`${user.label} (${user.divisionName})`);
    // A's client is onboarded, and since 20260801100000 an employee may see any
    // onboarded client in their own division — that is what lets them create
    // their own assignment on it. So B (same division) SEES the client now,
    // where before it was hidden. C (other division) still cannot: the widening
    // is division-scoped.
    //
    // The three assertions after this one are the ones that carry the weight,
    // and none of them moved. Seeing a client is not seeing the work on it:
    // B still gets nothing for A's assignment, document or stages.
    const clientVisible = isOwner || user.divisionName === a.divisionName;
    assert(
      Boolean(seen.client) === clientVisible,
      `${clientVisible ? "sees" : "cannot see"} A's client (onboarded, ${
        clientVisible ? "same" : "other"
      } division)`,
      seen.client ? `got "${seen.client.name}"` : "null",
    );
    assert(
      Boolean(seen.assignment) === isOwner,
      `${isOwner ? "sees" : "cannot see"} A's assignment`,
      seen.assignment ? seen.assignment.id : "null",
    );
    assert(
      Boolean(seen.document) === isOwner,
      `${isOwner ? "sees" : "cannot see"} A's document`,
      seen.document ? seen.document.name : "null",
    );
    assert(
      isOwner ? seen.stages > 0 : seen.stages === 0,
      `${isOwner ? "sees" : "cannot see"} A's stages`,
      `${seen.stages} rows`,
    );
    console.log("");
  }

  // -------------------------------------------------------------- HTTP layer
  console.log(`HTTP LAYER — real sessions against ${BASE_URL}\n`);

  for (const user of [a, b, c]) {
    const isOwner = user.id === a.id;
    const cookie = await signIn(user.email, user.password);

    const dashboard = await status("/dashboard", cookie);
    const client = await status(`/clients/${fixture.clientId}`, cookie);
    const assignment = await status(`/assignments/${fixture.assignmentId}`, cookie);
    const management = await status("/management", cookie);
    const download = await status(`/api/documents/${fixture.documentId}/download`, cookie);

    console.log(`${user.label} (${user.divisionName})`);
    // Control: proves the session works and the app is up, so a 404 below is
    // the policy talking and not a broken page.
    assert(dashboard === 200, "/dashboard reachable (session control)", `${dashboard}`);
    // Same rule as the DB layer above: an onboarded client is visible to its
    // whole division since 20260801100000, so B gets 200 here and C still 404.
    const clientVisible = isOwner || user.divisionName === a.divisionName;
    assert(
      client === (clientVisible ? 200 : 404),
      `/clients/<A's client> ${clientVisible ? "200" : "404"}`,
      `${client}`,
    );
    assert(
      assignment === (isOwner ? 200 : 404),
      `/assignments/<A's assignment> ${isOwner ? "200" : "404"}`,
      `${assignment}`,
    );
    assert(management === 404, "/management 404 (not a manager)", `${management}`);
    assert(
      download === (isOwner ? 307 : 404),
      `document download ${isOwner ? "307 signed URL" : "404 refused"}`,
      `${download}`,
    );
    console.log("");
  }

  await prisma.$disconnect();

  console.log(failures === 0 ? "PASS" : `FAIL (${failures})`);
  console.log(
    "\nTest accounts left in place deliberately. Remove them before the firm's" +
      "\nreal data goes into this database — see CLAUDE.md.",
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
