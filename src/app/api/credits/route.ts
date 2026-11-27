import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { creditTransactions, db } from "@/db";
import { handleApiError } from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";

/**
 * GET /api/credits
 * Returns the authenticated user's live credit balance, recent ledger transactions, and safe integration flags.
 */
export async function GET() {
  try {
    const user = await requireAuthenticatedUser();

    const transactions = await db.query.creditTransactions.findMany({
      where: eq(creditTransactions.userId, user.id),
      orderBy: [desc(creditTransactions.createdAt)],
      limit: 30,
    });

    return NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          creditMinutes: user.creditMinutes,
        },
        transactions,
        integrations: {
          xenditConfigured: Boolean(process.env.XENDIT_SECRET_KEY?.trim()),
          xenditCurrency: (process.env.XENDIT_CURRENCY ?? "IDR").toUpperCase(),
          stripeConfigured: Boolean(process.env.STRIPE_SECRET_KEY?.trim()),
          geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
          geminiModel:
            process.env.GEMINI_HIGHLIGHT_MODEL?.trim() ||
            process.env.GEMINI_MODEL?.trim() ||
            "gemini-3-flash-preview",
          geminiTranscribeModel:
            process.env.GEMINI_TRANSCRIBE_MODEL?.trim() ||
            "gemini-3.5-flash-lite",
          openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
          deepgramConfigured: Boolean(process.env.DEEPGRAM_API_KEY?.trim()),
          transcriptionProvider: (
            process.env.AI_TRANSCRIPTION_PROVIDER ?? "gemini"
          ).toLowerCase(),
          analysisProvider: (
            process.env.AI_ANALYSIS_PROVIDER ?? "gemini"
          ).toLowerCase(),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
