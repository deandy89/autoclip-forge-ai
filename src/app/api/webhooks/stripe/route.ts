import { NextResponse } from "next/server";
import Stripe from "stripe";
import { z } from "zod";
import { BadRequestError, handleApiError } from "@/lib/api-utils";
import {
  grantCreditsIdempotent,
  resolveBillingTargetUser,
} from "@/lib/credits";

const stripeEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    object: z
      .object({
        id: z.string().optional(),
        amount_total: z.number().nonnegative().optional(),
        amount: z.number().nonnegative().optional(),
        customer_email: z.string().email().optional(),
        customer_details: z
          .object({
            email: z.string().email().nullable().optional(),
          })
          .optional(),
        metadata: z.record(z.string(), z.string()).optional(),
      })
      .passthrough(),
  }),
});

function inferCreditMinutes(params: {
  metadata?: Record<string, string>;
  amountCents?: number;
}): number {
  const rawMinutes = params.metadata?.creditMinutes;
  if (rawMinutes) {
    const parsed = Number.parseInt(rawMinutes, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
    throw new BadRequestError("metadata.creditMinutes must be a positive integer");
  }

  const cents = params.amountCents ?? 0;
  if (cents >= 9900) return 500;
  if (cents >= 4900) return 200;
  if (cents >= 1900) return 60;
  if (cents > 0) return Math.max(10, Math.round(cents / 30));

  return 60;
}

/**
 * POST /api/webhooks/stripe
 * Processes Stripe checkout/payment webhooks (and signed/test events) idempotently to grant credit minutes.
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
    const allowUnsignedTest =
      process.env.STRIPE_TEST_ALLOW_UNSIGNED?.toLowerCase() === "true";

    let rawEvent: unknown;

    if (webhookSecret) {
      const signature = request.headers.get("stripe-signature");
      if (!signature) {
        throw new BadRequestError("Missing stripe-signature header");
      }

      const stripe = new Stripe(
        process.env.STRIPE_SECRET_KEY?.trim() || "sk_test_clipforge_placeholder"
      );

      try {
        rawEvent = stripe.webhooks.constructEvent(
          rawBody,
          signature,
          webhookSecret
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Invalid Stripe signature";
        throw new BadRequestError(`Webhook signature verification failed: ${message}`);
      }
    } else if (allowUnsignedTest) {
      try {
        rawEvent = JSON.parse(rawBody);
      } catch {
        throw new BadRequestError("Malformed JSON webhook payload");
      }
    } else {
      throw new BadRequestError(
        "STRIPE_WEBHOOK_SECRET is not configured and STRIPE_TEST_ALLOW_UNSIGNED is not enabled"
      );
    }

    const parsedEvent = stripeEventSchema.safeParse(rawEvent);
    if (!parsedEvent.success) {
      throw new BadRequestError(
        "Invalid Stripe webhook event schema",
        parsedEvent.error.issues
      );
    }

    const event = parsedEvent.data;
    if (
      event.type !== "checkout.session.completed" &&
      event.type !== "payment_intent.succeeded"
    ) {
      return NextResponse.json(
        { received: true, ignored: true, type: event.type },
        { status: 200 }
      );
    }

    const payload = event.data.object;
    const metadata = payload.metadata;
    const email =
      metadata?.email ??
      payload.customer_details?.email ??
      payload.customer_email ??
      null;

    const targetUser = await resolveBillingTargetUser({
      userId: metadata?.userId,
      email,
    });

    const creditMinutes = inferCreditMinutes({
      metadata,
      amountCents: payload.amount_total ?? payload.amount,
    });

    const result = await grantCreditsIdempotent({
      userId: targetUser.id,
      minutes: creditMinutes,
      referenceId: event.id,
      type: "purchase",
    });

    return NextResponse.json(
      {
        received: true,
        eventId: event.id,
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
