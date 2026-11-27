import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { creditTransactions, db, users, type User } from "@/db";
import { UnauthorizedError } from "@/lib/api-utils";

const DEFAULT_DEMO_EMAIL = "creator@clipforge.ai";
const DEFAULT_DEMO_NAME = "Alex Rivera";
const INITIAL_BONUS_MINUTES = 30;

/**
 * Resolves the authenticated user via modular Clerk-ready auth or local Demo mode.
 *
 * When migrating to Clerk in production:
 * 1. Set AUTH_MODE=clerk and configure Clerk env keys.
 * 2. Replace `resolveClerkSession()` with `const { userId } = await auth()` from `@clerk/nextjs/server`.
 */
async function resolveClerkSession(): Promise<{
  clerkId: string;
  email: string;
  name: string;
} | null> {
  // Placeholder hook for Clerk `@clerk/nextjs/server` integration.
  // Keeping this isolated lets all API routes stay auth-provider agnostic.
  return null;
}

async function provisionUserWithBonus(params: {
  clerkId?: string;
  email: string;
  name: string;
  bonusReferenceId: string;
}): Promise<User> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(users)
      .values({
        clerkId: params.clerkId ?? null,
        email: params.email,
        name: params.name,
        creditMinutes: INITIAL_BONUS_MINUTES,
      })
      .onConflictDoNothing()
      .returning();

    if (inserted[0]) {
      await tx.insert(creditTransactions).values({
        userId: inserted[0].id,
        amountMinutes: INITIAL_BONUS_MINUTES,
        type: "bonus",
        referenceId: params.bonusReferenceId,
      });
      return inserted[0];
    }

    const fallback = params.clerkId
      ? await tx.query.users.findFirst({
          where: eq(users.clerkId, params.clerkId),
        })
      : await tx.query.users.findFirst({
          where: eq(users.email, params.email),
        });

    if (!fallback) {
      throw new Error("Failed to provision user account");
    }

    return fallback;
  });
}

async function getOrCreateDemoUser(): Promise<User> {
  const headerStore = await headers();
  const headerEmail = headerStore.get("x-demo-user-email")?.trim().toLowerCase();

  const email =
    headerEmail ||
    process.env.DEMO_USER_EMAIL?.trim().toLowerCase() ||
    DEFAULT_DEMO_EMAIL;
  const name = process.env.DEMO_USER_NAME?.trim() || DEFAULT_DEMO_NAME;

  const existing = await db.query.users.findFirst({
    where: eq(users.email, email),
  });

  if (existing) {
    return existing;
  }

  return provisionUserWithBonus({
    email,
    name,
    bonusReferenceId: `demo-welcome:${email}`,
  });
}

async function getOrProvisionClerkUser(session: {
  clerkId: string;
  email: string;
  name: string;
}): Promise<User> {
  const existing = await db.query.users.findFirst({
    where: eq(users.clerkId, session.clerkId),
  });

  if (existing) {
    return existing;
  }

  return provisionUserWithBonus({
    clerkId: session.clerkId,
    email: session.email,
    name: session.name,
    bonusReferenceId: `clerk-welcome:${session.clerkId}`,
  });
}

/**
 * Returns the active authenticated user or throws 401 when strict Clerk mode is unauthenticated.
 */
export async function requireAuthenticatedUser(): Promise<User> {
  const authMode = (process.env.AUTH_MODE ?? "demo").toLowerCase();

  if (authMode === "clerk") {
    const clerkSession = await resolveClerkSession();
    if (!clerkSession) {
      throw new UnauthorizedError(
        "Clerk authentication required when AUTH_MODE=clerk"
      );
    }
    return getOrProvisionClerkUser(clerkSession);
  }

  return getOrCreateDemoUser();
}
