// Runs Prisma queries as the Postgres "authenticated" role with the caller's
// user id set as request.jwt.claims — the same mechanism PostgREST uses — so
// RLS policies (which read auth.uid()) are the real enforcement layer, not
// just an app-code check. The Prisma connection itself authenticates as the
// table owner and would otherwise bypass RLS entirely.
//
// Latency matters here: the database is a remote Supabase instance (~60ms per
// round trip), so every statement inside the transaction is a visible cost.
// Two rules follow, and both are load-bearing:
//   1. Both settings are applied in ONE statement, not two.
//   2. Callers must issue queries SEQUENTIALLY inside `fn`. A transaction is a
//      single connection — Promise.all there cannot actually run in parallel,
//      it just makes node-postgres warn and serialize. Prefer one query with
//      nested `include` over several round trips.
import type { Prisma } from "../../generated/prisma/client";
import { prisma } from "./prisma";

export async function withRLS<T>(
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const claims = JSON.stringify({ sub: userId, role: "authenticated" });
    await tx.$executeRaw`SELECT
      set_config('request.jwt.claims', ${claims}, true),
      set_config('role', 'authenticated', true)`;
    return fn(tx);
  });
}
