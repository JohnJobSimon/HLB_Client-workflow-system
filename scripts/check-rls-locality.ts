// Proves that the RLS claims withRLS() sets are scoped to their transaction and
// cannot bleed into the next request that reuses the same pooled connection.
//
// This is the test that would have caught a missing third argument to
// set_config: without is_local = true the setting is SESSION scoped, it
// survives COMMIT, and on a pooled connection the next user to be handed that
// connection inherits the previous user's identity — with RLS then happily
// enforcing the wrong person's access.
//
// Run: npx tsx scripts/check-rls-locality.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { Client } from "pg";

const CLAIMS = JSON.stringify({ sub: "11111111-1111-1111-1111-111111111111", role: "authenticated" });

// A single pg Client is exactly one connection, so "the next transaction on the
// same connection" is guaranteed rather than hoped for.
async function readAfterCommit(isLocal: boolean): Promise<string> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('request.jwt.claims', $1, $2)", [CLAIMS, isLocal]);
    await client.query("COMMIT");

    // A fresh statement, outside any transaction — this is what the next
    // request on a recycled connection would see.
    const { rows } = await client.query(
      "SELECT coalesce(current_setting('request.jwt.claims', true), '') AS claims",
    );
    return rows[0].claims;
  } finally {
    await client.end();
  }
}

async function main() {
  let failures = 0;

  const leaked = await readAfterCommit(false);
  console.log(`is_local = false -> after COMMIT: ${leaked === "" ? "(empty)" : leaked}`);
  if (leaked === "") {
    console.log("  ! control case did not leak — this check proves nothing, investigate");
    failures += 1;
  } else {
    console.log("  ✓ control case leaks as expected (this is the bug we are ruling out)");
  }

  const local = await readAfterCommit(true);
  console.log(`is_local = true  -> after COMMIT: ${local === "" ? "(empty)" : local}`);
  if (local === "") {
    console.log("  ✓ claims did not survive the transaction — what withRLS() does");
  } else {
    console.log("  ✗ CLAIMS LEAKED PAST COMMIT — withRLS is unsafe on a pooled connection");
    failures += 1;
  }

  // The real withRLS path, end to end: set claims in one transaction, then read
  // them back outside it through the same Prisma client and pool.
  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");

  const inside = await withRLS("11111111-1111-1111-1111-111111111111", async (tx) => {
    const rows = await tx.$queryRaw<{ claims: string; role: string }[]>`
      SELECT current_setting('request.jwt.claims', true) AS claims, current_user AS role`;
    return rows[0];
  });
  console.log(`withRLS inside  -> role=${inside.role} claims=${inside.claims ? "set" : "(empty)"}`);

  const after = await prisma.$queryRaw<{ claims: string | null; role: string }[]>`
    SELECT current_setting('request.jwt.claims', true) AS claims, current_user AS role`;
  const afterClaims = after[0].claims ?? "";
  console.log(
    `withRLS after   -> role=${after[0].role} claims=${afterClaims === "" ? "(empty)" : afterClaims}`,
  );

  if (afterClaims !== "") {
    console.log("  ✗ claims survived withRLS() — impersonation risk on connection reuse");
    failures += 1;
  } else if (after[0].role === "authenticated") {
    console.log("  ✗ role stayed 'authenticated' after the transaction");
    failures += 1;
  } else {
    console.log("  ✓ both claims and role reverted once the transaction ended");
  }

  await prisma.$disconnect();
  console.log(failures === 0 ? "\nPASS" : `\nFAIL (${failures})`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
