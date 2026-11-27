import { NextResponse } from "next/server";
import { z } from "zod";
import { BadRequestError, handleApiError, parseJsonBody } from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import { findCreditPackById } from "@/lib/billing-plans";
import { createXenditInvoice } from "@/lib/xendit";

const checkoutSchema = z.object({
  packId: z.string().trim().min(1, "packId is required"),
});

/**
 * POST /api/payments/xendit/checkout
 * Creates a Xendit v2 hosted trial/production invoice and returns the checkout URL.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await parseJsonBody(request, checkoutSchema);
    const pack = findCreditPackById(body.packId);

    if (!pack) {
      throw new BadRequestError(`Unknown credit pack: ${body.packId}`);
    }

    const requestOrigin = new URL(request.url).origin;
    const appBaseUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() || requestOrigin;

    const invoice = await createXenditInvoice({
      userId: user.id,
      payerEmail: user.email,
      pack,
      appBaseUrl,
    });

    return NextResponse.json(
      {
        invoiceId: invoice.id,
        externalId: invoice.external_id,
        invoiceUrl: invoice.invoice_url,
        amount: invoice.amount,
        currency: invoice.currency,
        pack,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
