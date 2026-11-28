import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  pgPool: Pool | undefined;
};

function getConnectionString(): string {
  return (
    process.env.DATABASE_URL_POOLED?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    "postgresql://clipforge:clipforge_secret@localhost:5432/clipforge"
  );
}

function shouldUseSsl(connectionString: string): boolean {
  if (process.env.DATABASE_SSL?.toLowerCase() === "false") {
    return false;
  }
  if (process.env.DATABASE_SSL?.toLowerCase() === "true") {
    return true;
  }
  if (/sslmode=disable/i.test(connectionString)) {
    return false;
  }
  if (/sslmode=(require|verify-ca|verify-full|prefer)/i.test(connectionString)) {
    return true;
  }
  const isLocalHost =
    /(@|\/\/)(localhost|127\.0\.0\.1|postgres)(:|\/|$)/i.test(connectionString);
  return !isLocalHost;
}

const connectionString = getConnectionString();

/**
 * Reuses a singleton PostgreSQL connection pool across hot reloads and warm serverless invocations.
 */
export const pool =
  globalForDb.pgPool ??
  new Pool({
    connectionString,
    max: process.env.VERCEL ? 3 : 10,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 20000,
    ...(shouldUseSsl(connectionString)
      ? { ssl: { rejectUnauthorized: false } }
      : {}),
  });

globalForDb.pgPool = pool;

export const db = drizzle(pool, { schema });
export * from "./schema";
