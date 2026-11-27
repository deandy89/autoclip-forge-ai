import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  pgPool: Pool | undefined;
};

function getConnectionString(): string {
  return (
    process.env.DATABASE_URL ??
    "postgresql://clipforge:clipforge_secret@localhost:5432/clipforge"
  );
}

/**
 * Reuses a singleton PostgreSQL connection pool across Next.js hot reloads.
 */
export const pool =
  globalForDb.pgPool ??
  new Pool({
    connectionString: getConnectionString(),
    max: 10,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.pgPool = pool;
}

export const db = drizzle(pool, { schema });
export * from "./schema";
