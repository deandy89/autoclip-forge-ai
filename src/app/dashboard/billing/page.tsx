"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  Zap,
} from "lucide-react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { CreditTransaction } from "@/db/schema";
import { CREDIT_PACKS, type CreditPack } from "@/lib/billing-plans";

interface CreditsUser {
  id: string;
  email: string;
  name: string;
  creditMinutes: number;
}

interface BillingIntegrations {
  xenditConfigured: boolean;
  xenditCurrency: string;
  stripeConfigured: boolean;
}

export default function BillingPage() {
  const [user, setUser] = useState<CreditsUser | null>(null);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  const [integrations, setIntegrations] = useState<BillingIntegrations | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCredits = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/credits", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load billing info");
      setUser(data.user);
      setTransactions(data.transactions ?? []);
      setIntegrations(data.integrations ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load credits");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCredits();

    const params = new URLSearchParams(window.location.search);
    const paymentStatus = params.get("payment");
    if (paymentStatus === "success") {
      setFeedback(
        "Payment completed! Your Xendit trial webhook will update your credit minutes automatically once confirmed."
      );
    } else if (paymentStatus === "failed") {
      setError("Xendit checkout was cancelled or failed. No credits were charged.");
    }
  }, [loadCredits]);

  async function handleXenditCheckout(pack: CreditPack) {
    setBusyAction(`xendit-checkout:${pack.id}`);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch("/api/payments/xendit/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packId: pack.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Unable to create Xendit trial invoice");
      }

      window.open(data.invoiceUrl, "_blank", "noopener,noreferrer");
      setFeedback(
        `Created Xendit trial invoice (${data.invoiceId}). Complete payment in the opened checkout tab.`
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Xendit checkout failed"
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSimulateXenditWebhook(pack: CreditPack) {
    if (!user) return;
    setBusyAction(`xendit-sim:${pack.id}`);
    setFeedback(null);
    setError(null);
    try {
      const invoiceId = `xendit_trial_${pack.id}_${Date.now()}`;
      const currency = integrations?.xenditCurrency ?? "IDR";
      const amount =
        currency === "USD"
          ? Math.round(pack.amountUsdCents / 100)
          : pack.amountIdr;

      const res = await fetch("/api/webhooks/xendit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: invoiceId,
          external_id: `clipforge:${user.id}:${pack.id}:${pack.minutes}:${Date.now()}`,
          status: "PAID",
          amount,
          paid_amount: amount,
          currency,
          payer_email: user.email,
          metadata: {
            userId: user.id,
            packId: pack.id,
            creditMinutes: String(pack.minutes),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Xendit test webhook failed");
      }

      setFeedback(
        `Credited +${data.creditedMinutes} minutes via Xendit trial webhook (${invoiceId}).`
      );
      await loadCredits();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Xendit simulation failed"
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSimulateStripeWebhook(pack: CreditPack) {
    if (!user) return;
    setBusyAction(`stripe-sim:${pack.id}`);
    setFeedback(null);
    setError(null);

    try {
      const eventId = `evt_test_${pack.id}_${Date.now()}`;
      const res = await fetch("/api/webhooks/stripe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: eventId,
          type: "checkout.session.completed",
          data: {
            object: {
              id: `cs_test_${Date.now()}`,
              amount_total: pack.amountUsdCents,
              metadata: {
                userId: user.id,
                creditMinutes: String(pack.minutes),
              },
            },
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Stripe test webhook failed");
      }

      setFeedback(
        `Credited +${data.creditedMinutes} minutes via Stripe test webhook (${eventId}).`
      );
      await loadCredits();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test purchase failed");
    } finally {
      setBusyAction(null);
    }
  }

  const currency = integrations?.xenditCurrency ?? "IDR";

  return (
    <DashboardShell
      creditMinutes={user?.creditMinutes ?? null}
      userName={user?.name}
      userEmail={user?.email}
    >
      <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Credits & Billing
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Pay with Xendit Sandbox/Trial invoices or simulate Xendit & Stripe
              webhooks.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge
              variant={integrations?.xenditConfigured ? "emerald" : "secondary"}
            >
              Xendit:{" "}
              {integrations?.xenditConfigured ? "API Key Active" : "Trial Simulator"}
            </Badge>
          </div>
        </div>

        <Card className="bg-background">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Current Balance</CardTitle>
              <CardDescription>
                Deducted per source video minute on project creation.
              </CardDescription>
            </div>
            <Badge variant="emerald" className="px-3 py-1 font-mono text-sm">
              <Clock className="mr-1.5 h-4 w-4" />
              {loading ? "..." : `${user?.creditMinutes ?? 0} minutes`}
            </Badge>
          </CardHeader>
        </Card>

        {feedback && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
            <span>{feedback}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Credit Packs with Xendit Trial Checkout + Webhook Simulators */}
        <div className="grid gap-4 md:grid-cols-3">
          {CREDIT_PACKS.map((pack) => (
            <Card key={pack.id} className="flex flex-col justify-between bg-background">
              <CardHeader>
                <CardTitle className="text-base">{pack.label}</CardTitle>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-bold">
                    {currency === "IDR"
                      ? pack.priceIdrLabel
                      : pack.priceUsdLabel}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    / {pack.minutes} minutes
                  </span>
                </div>
                <CardDescription className="pt-1 text-xs">
                  {pack.description}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button
                  type="button"
                  className="w-full"
                  disabled={loading || busyAction !== null}
                  onClick={() => void handleXenditCheckout(pack)}
                >
                  {busyAction === `xendit-checkout:${pack.id}` ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ExternalLink className="h-4 w-4" />
                  )}
                  Pay with Xendit (Trial)
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full"
                  disabled={loading || busyAction !== null}
                  onClick={() => void handleSimulateXenditWebhook(pack)}
                >
                  {busyAction === `xendit-sim:${pack.id}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5 text-primary" />
                  )}
                  Simulate Xendit Webhook
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full text-xs text-muted-foreground"
                  disabled={loading || busyAction !== null}
                  onClick={() => void handleSimulateStripeWebhook(pack)}
                >
                  {busyAction === `stripe-sim:${pack.id}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CreditCard className="h-3.5 w-3.5" />
                  )}
                  Simulate Stripe Webhook
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Transaction Ledger */}
        <Card className="bg-background">
          <CardHeader>
            <CardTitle className="text-base">Credit Ledger</CardTitle>
            <CardDescription>
              Immutable audit trail of Xendit/Stripe purchases, usage
              deductions, and bonuses.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {transactions.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No credit transactions recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {transactions.map((tx) => {
                  const isPositive = tx.amountMinutes > 0;
                  return (
                    <div
                      key={tx.id}
                      className="flex items-center justify-between gap-4 py-3 text-sm"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className={
                            isPositive
                              ? "flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700"
                              : "flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600"
                          }
                        >
                          {isPositive ? (
                            <ArrowDownLeft className="h-4 w-4" />
                          ) : (
                            <ArrowUpRight className="h-4 w-4" />
                          )}
                        </span>
                        <div>
                          <p className="font-medium capitalize text-foreground">
                            {tx.type}
                          </p>
                          <p className="font-mono text-xs text-muted-foreground">
                            {tx.referenceId ?? "system"}
                          </p>
                        </div>
                      </div>

                      <div className="text-right">
                        <p
                          className={
                            isPositive
                              ? "font-mono font-semibold text-emerald-700"
                              : "font-mono font-semibold text-foreground"
                          }
                        >
                          {isPositive ? `+${tx.amountMinutes}` : tx.amountMinutes}
                          m
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(tx.createdAt).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </DashboardShell>
  );
}
