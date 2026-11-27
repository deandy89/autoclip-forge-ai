import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { creditTransactions, db, users, type User } from "@/db";
import { NotFoundError, PaymentRequiredError } from "@/lib/api-utils";

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Converts a video duration in seconds to whole billable credit minutes (minimum 1).
 */
export function calculateRequiredCreditMinutes(durationSeconds: number): number {
  const safeSeconds = Math.max(1, Math.ceil(durationSeconds));
  return Math.max(1, Math.ceil(safeSeconds / 60));
}

/**
 * Atomically deducts credit minutes inside an active transaction and logs a `usage` row.
 */
export async function deductCreditsTx(
  tx: DbTransaction,
  params: {
    userId: string;
    minutes: number;
    referenceId: string;
  }
): Promise<User> {
  const { userId, minutes, referenceId } = params;

  const updated = await tx
    .update(users)
    .set({
      creditMinutes: sql`${users.creditMinutes} - ${minutes}`,
    })
    .where(and(eq(users.id, userId), gte(users.creditMinutes, minutes)))
    .returning();

  if (!updated[0]) {
    const existing = await tx.query.users.findFirst({
      where: eq(users.id, userId),
    });

    if (!existing) {
      throw new NotFoundError("User account not found");
    }

    throw new PaymentRequiredError(
      `Insufficient credits: this video requires ${minutes} credit minute(s), but you have ${existing.creditMinutes} remaining.`,
      {
        requiredMinutes: minutes,
        availableMinutes: existing.creditMinutes,
      }
    );
  }

  await tx.insert(creditTransactions).values({
    userId,
    amountMinutes: -minutes,
    type: "usage",
    referenceId,
  });

  return updated[0];
}

/**
 * Refunds credit minutes if job dispatch fails after an initial deduction.
 */
export async function refundCredits(params: {
  userId: string;
  minutes: number;
  referenceId: string;
}): Promise<void> {
  const { userId, minutes, referenceId } = params;

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({
        creditMinutes: sql`${users.creditMinutes} + ${minutes}`,
      })
      .where(eq(users.id, userId));

    await tx.insert(creditTransactions).values({
      userId,
      amountMinutes: minutes,
      type: "bonus",
      referenceId: `refund:${referenceId}`,
    });
  });
}

/**
 * Idempotently grants purchased or bonus credit minutes for a given reference ID.
 * Inserts the ledger record first with conflict handling to prevent concurrent double-credits.
 */
export async function grantCreditsIdempotent(params: {
  userId: string;
  minutes: number;
  referenceId: string;
  type?: "purchase" | "bonus";
}): Promise<{ user: User; duplicate: boolean }> {
  const { userId, minutes, referenceId, type = "purchase" } = params;

  return db.transaction(async (tx) => {
    const insertedTx = await tx
      .insert(creditTransactions)
      .values({
        userId,
        amountMinutes: minutes,
        type,
        referenceId,
      })
      .onConflictDoNothing({
        target: [
          creditTransactions.userId,
          creditTransactions.type,
          creditTransactions.referenceId,
        ],
      })
      .returning({ id: creditTransactions.id });

    if (!insertedTx[0]) {
      const user = await tx.query.users.findFirst({
        where: eq(users.id, userId),
      });
      if (!user) {
        throw new NotFoundError("User account not found");
      }
      return { user, duplicate: true };
    }

    const updated = await tx
      .update(users)
      .set({
        creditMinutes: sql`${users.creditMinutes} + ${minutes}`,
      })
      .where(eq(users.id, userId))
      .returning();

    if (!updated[0]) {
      throw new NotFoundError("User account not found");
    }

    return { user: updated[0], duplicate: false };
  });
}

/**
 * Resolves a billing webhook target user by internal UUID, Clerk ID, or email address.
 */
export async function resolveBillingTargetUser(params: {
  userId?: string;
  email?: string | null;
}): Promise<User> {
  if (params.userId) {
    const uuidCheck = z.string().uuid().safeParse(params.userId);
    if (uuidCheck.success) {
      const byId = await db.query.users.findFirst({
        where: eq(users.id, uuidCheck.data),
      });
      if (byId) return byId;
    }

    const byClerk = await db.query.users.findFirst({
      where: eq(users.clerkId, params.userId),
    });
    if (byClerk) return byClerk;
  }

  if (params.email) {
    const byEmail = await db.query.users.findFirst({
      where: eq(users.email, params.email.trim().toLowerCase()),
    });
    if (byEmail) return byEmail;
  }

  throw new NotFoundError(
    "Unable to match payment webhook event to an existing user account"
  );
}
