// Counts the database round trips each page costs, per request, against the
// running app — the measurement the round-trip work is judged by.
//
// Why round trips and not milliseconds: the database is remote (~60ms away from
// a laptop in the Gulf, ~1ms from a Vercel function in bom1), so wall-clock
// numbers say more about where you are sitting than about the code. The count
// is the part that survives the move to production.
//
// A transaction costs two round trips before it runs any query of its own
// (BEGIN and COMMIT). Prisma logs COMMIT but not BEGIN, so the totals below add
// one round trip per COMMIT seen.
//
// Signs in without needing a password: the service role mints a magic link and
// verifyOtp exchanges it for a session, which is then sent as the cookies
// @supabase/ssr would have written.
//
// Run (two terminals):
//   rm -f /tmp/prisma-queries.log
//   PRISMA_QUERY_LOG=/tmp/prisma-queries.log npm run dev
//   PRISMA_QUERY_LOG=/tmp/prisma-queries.log npx tsx scripts/check-round-trips.ts
//
// Override the account with AS_EMAIL, the app with BASE_URL.
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { readFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const AS_EMAIL = process.env.AS_EMAIL ?? "manager@test.local";
const LOG_PATH = process.env.PRISMA_QUERY_LOG;

if (!LOG_PATH) {
  console.error("PRISMA_QUERY_LOG must be set, and the dev server must be running with the same value.");
  process.exit(1);
}

async function signIn(email: string): Promise<string> {
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw new Error(`generateLink failed for ${email}: ${error.message}`);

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

  const { error: verifyError } = await supabase.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: "magiclink",
  });
  if (verifyError) throw new Error(`verifyOtp failed for ${email}: ${verifyError.message}`);

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function logLines(): string[] {
  try {
    return readFileSync(LOG_PATH!, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function measure(path: string, cookie: string) {
  // One warm request first: the very first hit of a route in dev also pays
  // Turbopack compilation, which has nothing to do with the database.
  await fetch(`${BASE_URL}${path}`, { headers: { cookie } });
  await wait(400);

  const before = logLines().length;
  const startedAt = performance.now();
  const response = await fetch(`${BASE_URL}${path}`, { headers: { cookie } });
  const elapsed = performance.now() - startedAt;
  await wait(600);

  const statements = logLines().slice(before);
  const transactions = statements.filter((line) => line.includes("COMMIT")).length;
  const roundTrips = statements.length + transactions;
  const inStatements = statements.reduce((total, line) => total + Number(line.split(" ")[1]), 0);

  return { path, status: response.status, roundTrips, transactions, inStatements, elapsed, statements };
}

async function main() {
  const cookie = await signIn(AS_EMAIL);

  const clientId = process.env.CLIENT_ID;
  const assignmentId = process.env.ASSIGNMENT_ID;

  const paths = ["/dashboard", "/clients", "/management"];
  if (clientId) paths.splice(2, 0, `/clients/${clientId}`);
  if (assignmentId) paths.splice(3, 0, `/assignments/${assignmentId}`);

  console.log(`${BASE_URL} as ${AS_EMAIL}\n`);
  console.log("route                round trips  transactions  in statements  request");

  for (const path of paths) {
    const result = await measure(path, cookie);
    const label = path.replace(/\/[0-9a-f-]{36}$/, "/:id");
    console.log(
      `${label.padEnd(20)} ${String(result.roundTrips).padStart(11)}  ` +
        `${String(result.transactions).padStart(12)}  ` +
        `${(result.inStatements.toFixed(0) + "ms").padStart(13)}  ` +
        `${result.elapsed.toFixed(0)}ms${result.status === 200 ? "" : ` (HTTP ${result.status})`}`,
    );
    if (process.env.VERBOSE) {
      for (const statement of result.statements) {
        const [, duration, ...sql] = statement.split(" ");
        console.log(`      ${(duration + "ms").padStart(7)}  ${sql.join(" ").slice(0, 70)}`);
      }
    }
  }
}

main();
