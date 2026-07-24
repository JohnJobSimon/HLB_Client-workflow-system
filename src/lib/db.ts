// Runs a Prisma query as the Postgres "authenticated" role with the caller's
// user id set as request.jwt.claims — the same mechanism PostgREST uses — so
// RLS policies (which read auth.uid()) are the real enforcement layer, not
// just an app-code check. The Prisma connection itself authenticates as a
// superuser and would otherwise bypass RLS entirely.
import { Prisma } from "../../generated/prisma/client";
import { prisma } from "./prisma";

export async function withRLS<T>(
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const claims = JSON.stringify({ sub: userId, role: "authenticated" });
    await tx.$executeRaw`SELECT set_config('request.jwt.claims', ${claims}, true)`;
    await tx.$executeRaw`SET LOCAL ROLE authenticated`;
    return fn(tx);
  });
}
