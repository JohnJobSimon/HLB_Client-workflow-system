// Shared Prisma Client singleton, wired to Supabase Postgres via the pg driver adapter.
// Reused across hot-reloads in dev so we don't exhaust the connection pool.
//
// Optional statement log: set PRISMA_QUERY_LOG to a file path and every
// statement is appended to it as "<epoch ms> <duration ms> <sql>". The database
// is remote (~60ms per round trip), so the statement *count* per page is the
// number that matters, and counting it beats reasoning about it —
// scripts/check-round-trips.ts reads this file. Off unless the variable is set.
//
// Development only, deliberately: a serverless filesystem is read-only outside
// /tmp, so if this variable ever made it into the production environment the
// write would throw on every single query. Ignoring it there is safer than
// trusting nobody will paste the whole env file into Vercel.
import { appendFileSync } from "node:fs";
import { PrismaClient } from "../../generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });

const queryLogPath =
  process.env.NODE_ENV === "production" ? undefined : process.env.PRISMA_QUERY_LOG;

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient(
    queryLogPath ? { adapter, log: [{ level: "query", emit: "event" }] } : { adapter },
  );

if (queryLogPath && !globalForPrisma.prisma) {
  // Prisma does not emit BEGIN, so a reader counts one extra round trip per
  // COMMIT to get the true total.
  prisma.$on("query" as never, (event: { duration: number; query: string }) => {
    const sql = event.query.replace(/\s+/g, " ").trim();
    appendFileSync(queryLogPath, `${Date.now()} ${Math.round(event.duration)} ${sql}\n`);
  });
}

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
