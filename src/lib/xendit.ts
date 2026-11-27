import crypto from "node:crypto";
import { ServiceUnavailableError } from "@/lib/api-utils";
import type { CreditPack } from "@/lib/billing-plans";

export interface XenditInvoiceResponse {
  id: string;
  external_id: string;
  status: string;
  amount: number;
  currency: string;
  invoice_url: string;
  expiry_date?: string;
}

/**
 * Formats a deterministic external_id encoding userId, packId, and credit minutes for Xendit invoices.
 */
export function buildXenditExternalId(params: {
  userId: string;
  packId: string;
  minutes: number;
}): string {
  return `clipforge:${params.userId}:${params.packId}:${params.minutes}:${Date.now()}`;
}

/**
 * Extracts userId, packId, and creditMinutes encoded in a ClipForge Xendit external_id.
 */
export function parseXenditExternalId(externalId: string): {
  userId?: string;
  packId?: string;
  minutes?: number;
} {
  const parts = externalId.split(":");
  if (parts.length < 4 || parts[0] !== "clipforge") {
    return {};
  }

  const parsedMinutes = Number.parseInt(parts[3], 10);
  return {
    userId: parts[1] || undefined,
    packId: parts[2] || undefined,
    minutes:
      Number.isFinite(parsedMinutes) && parsedMinutes > 0
        ? parsedMinutes
        : undefined,
  };
}

/**
 * Performs constant-time verification of Xendit's `x-callback-token` header.
 */
export function verifyXenditCallbackToken(
  incomingToken: string | null,
  expectedToken: string
): boolean {
  if (!incomingToken) return false;
  const a = Buffer.from(incomingToken.trim(), "utf8");
  const b = Buffer.from(expectedToken.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Creates a Xendit v2 hosted Invoice URL (supports Xendit sandbox/trial secret keys).
 */
export async function createXenditInvoice(params: {
  userId: string;
  payerEmail: string;
  pack: CreditPack;
  appBaseUrl: string;
}): Promise<XenditInvoiceResponse> {
  const secretKey = process.env.XENDIT_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new ServiceUnavailableError(
      "Xendit is not configured yet. Set XENDIT_SECRET_KEY in .env.local or use Simulate Xendit Webhook for local testing.",
      { missingService: "xendit" }
    );
  }

  const currency = (process.env.XENDIT_CURRENCY ?? "IDR").toUpperCase();
  const amount =
    currency === "USD"
      ? Math.round(params.pack.amountUsdCents / 100)
      : params.pack.amountIdr;

  const externalId = buildXenditExternalId({
    userId: params.userId,
    packId: params.pack.id,
    minutes: params.pack.minutes,
  });

  const authHeader = `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;
  const baseUrl = params.appBaseUrl.replace(/\/$/, "");

  const res = await fetch("https://api.xendit.co/v2/invoices", {
    method: "POST",
    headers: {
      Authorization: authHeader,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      external_id: externalId,
      amount,
      currency,
      payer_email: params.payerEmail,
      description: `ClipForge AI — ${params.pack.label} (${params.pack.minutes} credit minutes)`,
      invoice_duration: 86400,
      success_redirect_url: `${baseUrl}/dashboard/billing?payment=success&provider=xendit`,
      failure_redirect_url: `${baseUrl}/dashboard/billing?payment=failed&provider=xendit`,
      metadata: {
        userId: params.userId,
        packId: params.pack.id,
        creditMinutes: String(params.pack.minutes),
      },
    }),
  });

  const body = (await res.json()) as Partial<XenditInvoiceResponse> & {
    message?: string;
    error_code?: string;
  };

  if (!res.ok || !body.invoice_url || !body.id) {
    throw new ServiceUnavailableError(
      `Xendit Invoice API failed (${res.status}): ${body.message ?? body.error_code ?? "Unknown error"}`
    );
  }

  return body as XenditInvoiceResponse;
}
