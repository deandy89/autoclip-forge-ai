import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/health
 * Non-secret readiness endpoint for verifying Vercel / deployment env configuration.
 */
export async function GET() {
  const databaseConfigured = Boolean(
    process.env.DATABASE_URL_POOLED?.trim() ||
      process.env.DATABASE_URL?.trim() ||
      process.env.POSTGRES_URL?.trim()
  );
  const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
  const r2Configured = Boolean(
    process.env.R2_ACCOUNT_ID?.trim() &&
      process.env.R2_ACCESS_KEY_ID?.trim() &&
      process.env.R2_SECRET_ACCESS_KEY?.trim() &&
      process.env.R2_BUCKET_NAME?.trim()
  );

  let databaseConnected = false;
  let schemaReady = false;
  let databaseError: string | null = null;

  try {
    await db.execute(sql`SELECT 1`);
    databaseConnected = true;
    await db.execute(sql`SELECT id FROM users LIMIT 1`);
    schemaReady = true;
  } catch (err) {
    databaseError =
      err instanceof Error
        ? err.message.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[REDACTED]")
        : "Database check failed";
  }

  const healthy = databaseConnected && schemaReady;
  return NextResponse.json(
    {
      ok: healthy,
      runtime: process.env.VERCEL ? "vercel" : "node",
      authMode: (process.env.AUTH_MODE ?? "demo").toLowerCase(),
      services: {
        databaseConfigured,
        databaseConnected,
        schemaReady,
        redisConfigured,
        r2Configured,
      },
      ...(databaseError ? { databaseError } : {}),
    },
    { status: healthy ? 200 : 503 }
  );
}
