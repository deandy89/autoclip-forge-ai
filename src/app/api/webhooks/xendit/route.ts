import { NextResponse } from "next/server";
import { z } from "zod";
import {
  BadRequestError,
  handleApiError,
  UnauthorizedError,
} from "@/lib/api-utils";
import { findCreditPackById } from "@/lib/billing-plans";
import {
  grantCreditsIdempotent,
  resolveBillingTargetUser,
} from "@/lib/credits";
import { parseXenditExternalId, verifyXenditCallbackToken } from "@/lib/xendit";

const xenditWebhookSchema = z
  .object({
    id: z.string().min(1, "Xendit invoice id is required"),
    external_id: z.string().min(1, "external_id is required"),
    status: z.string().min(1),
    amount: z.number().nonnegative().optional(),
    paid_amount: z.number().nonnegative().optional(),
    currency: z.string().optional(),
    payer_email: z.string().email().optional(),
    metadata: z.record(z.string(), z.string()).optional(),
  })
  .passthrough();

function resolveCreditMinutes(params: {
  metadata?: Record<string, string>;
  externalMinutes?: number;
  packId?: string;
  paidAmount?: number;
  currency?: string;
}): number {
  const metaMinutes = params.metadata?.creditMinutes;
  if (metaMinutes) {
    const parsed = Number.parseInt(metaMinutes, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    throw new BadRequestError("metadata.creditMinutes must be a positive integer");
  }

  if (params.externalMinutes && params.externalMinutes > 0) {
    return params.externalMinutes;
  }

  if (params.packId) {
    const pack = findCreditPackById(params.packId);
    if (pack) return pack.minutes;
  }

  const amount = params.paidAmount ?? 0;
  const currency = (params.currency ?? "IDR").toUpperCase();
  if (currency === "IDR") {
    if (amount >= 1499000) return 500;
    if (amount >= 749000) return 200;
    if (amount >= 299000) return 60;
  } else {
    if (amount >= 99) return 500;
    if (amount >= 49) return 200;
    if (amount >= 19) return 60;
  }

  return 60;
}

/**
 * POST /api/webhooks/xendit
 * Verifies Xendit `x-callback-token` (or test fallback) and idempotently credits paid invoice minutes.
 */
export async function POST(request: Request) {
  try {
    const expectedToken = process.env.XENDIT_WEBHOOK_TOKEN?.trim();
    const allowUnsignedTest =
      process.env.XENDIT_TEST_ALLOW_UNSIGNED?.toLowerCase() === "true";

    if (expectedToken) {
      const incomingToken = request.headers.get("x-callback-token");
      if (!verifyXenditCallbackToken(incomingToken, expectedToken)) {
        throw new UnauthorizedError("Invalid Xendit x-callback-token");
      }
    } else if (!allowUnsignedTest) {
      throw new BadRequestError(
        "XENDIT_WEBHOOK_TOKEN is not configured and XENDIT_TEST_ALLOW_UNSIGNED is not enabled"
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await request.json();
    } catch {
      throw new BadRequestError("Malformed Xendit JSON webhook payload");
    }

    const parsed = xenditWebhookSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new BadRequestError(
        "Invalid Xendit invoice webhook payload",
        parsed.error.issues
      );
    }

    const payload = parsed.data;
    const normalizedStatus = payload.status.toUpperCase();
    if (normalizedStatus !== "PAID" && normalizedStatus !== "SETTLED") {
      return NextResponse.json(
        { received: true, ignored: true, status: normalizedStatus },
        { status: 200 }
      );
    }

    const externalParsed = parseXenditExternalId(payload.external_id);
    const targetUser = await resolveBillingTargetUser({
      userId: payload.metadata?.userId ?? externalParsed.userId,
      email: payload.metadata?.email ?? payload.payer_email,
    });

    const creditMinutes = resolveCreditMinutes({
      metadata: payload.metadata,
      externalMinutes: externalParsed.minutes,
      packId: payload.metadata?.packId ?? externalParsed.packId,
      paidAmount: payload.paid_amount ?? payload.amount,
      currency: payload.currency,
    });

    const result = await grantCreditsIdempotent({
      userId: targetUser.id,
      minutes: creditMinutes,
      referenceId: `xendit:${payload.id}`,
      type: "purchase",
    });

    return NextResponse.json(
      {
        received: true,
        provider: "xendit",
        invoiceId: payload.id,
        userId: result.user.id,
        creditedMinutes: result.duplicate ? 0 : creditMinutes,
        remainingCredits: result.user.creditMinutes,
        duplicate: result.duplicate,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
