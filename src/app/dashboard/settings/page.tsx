"use client";

import { useEffect, useState } from "react";
import { CreditCard, ShieldCheck, Sparkles, Video } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface SettingsUser {
  id: string;
  email: string;
  name: string;
  creditMinutes: number;
}

interface IntegrationsState {
  xenditConfigured: boolean;
  xenditCurrency: string;
  stripeConfigured: boolean;
  geminiConfigured: boolean;
  geminiModel: string;
  openaiConfigured: boolean;
  deepgramConfigured: boolean;
  transcriptionProvider: string;
  analysisProvider: string;
}

export default function SettingsPage() {
  const [user, setUser] = useState<SettingsUser | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationsState | null>(
    null
  );

  useEffect(() => {
    void fetch("/api/credits", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data.user) setUser(data.user);
        if (data.integrations) setIntegrations(data.integrations);
      })
      .catch(() => {});
  }, []);

  return (
    <DashboardShell
      creditMinutes={user?.creditMinutes ?? null}
      userName={user?.name}
      userEmail={user?.email}
    >
      <main className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6 lg:p-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Workspace Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Account details, Gemini AI pipeline configuration, and Xendit trial
            billing status.
          </p>
        </div>

        <Card className="bg-background">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-5 w-5 text-primary" />
                <CardTitle className="text-base">Creator Account</CardTitle>
              </div>
              <Badge variant="emerald">Clerk-Ready Modular Auth</Badge>
            </div>
            <CardDescription>
              Currently running with modular Demo / Clerk-ready authentication.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-secondary/40 p-3.5">
              <p className="text-xs text-muted-foreground">Display Name</p>
              <p className="mt-1 font-medium text-foreground">
                {user?.name ?? "Alex Rivera"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-secondary/40 p-3.5">
              <p className="text-xs text-muted-foreground">Account Email</p>
              <p className="mt-1 font-medium text-foreground">
                {user?.email ?? "creator@clipforge.ai"}
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 sm:grid-cols-2">
          <Card className="bg-background">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">AI Hook Pipeline</CardTitle>
                </div>
                <Badge
                  variant={
                    integrations?.geminiConfigured ? "emerald" : "secondary"
                  }
                >
                  {integrations?.geminiConfigured
                    ? `Gemini (${integrations.geminiModel})`
                    : "Key Not Set"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>
                • Transcription Provider:{" "}
                <code className="font-mono text-foreground">
                  {integrations?.transcriptionProvider ?? "gemini"}
                </code>{" "}
                (supports Gemini Audio, OpenAI Whisper, Deepgram)
              </p>
              <p>
                • Hook Analysis Provider:{" "}
                <code className="font-mono text-foreground">
                  {integrations?.analysisProvider ?? "gemini"}
                </code>{" "}
                (supports Gemini Flash & GPT-4o-mini)
              </p>
            </CardContent>
          </Card>

          <Card className="bg-background">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">Payment Gateways</CardTitle>
                </div>
                <Badge
                  variant={
                    integrations?.xenditConfigured ? "emerald" : "secondary"
                  }
                >
                  {integrations?.xenditConfigured
                    ? "Xendit Live/Trial"
                    : "Test Mode"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p>
                • Xendit Trial Checkout:{" "}
                {integrations?.xenditConfigured
                  ? `Active (${integrations.xenditCurrency})`
                  : "Set XENDIT_SECRET_KEY in .env.local"}
              </p>
              <p>
                • Stripe Fallback:{" "}
                {integrations?.stripeConfigured
                  ? "Configured"
                  : "Webhook test mode ready"}
              </p>
            </CardContent>
          </Card>
        </div>

        <Card className="bg-background">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Video className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">FFmpeg Render Spec</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-xs text-muted-foreground">
            <p>• Output aspect ratio: 9:16 vertical (1080 × 1920)</p>
            <p>
              • Codec: H.264 (<code className="font-mono">libx264</code>) + AAC
              + libass burn-in subtitles
            </p>
          </CardContent>
        </Card>
      </main>
    </DashboardShell>
  );
}
