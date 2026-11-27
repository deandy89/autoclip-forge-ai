import Link from "next/link";
import {
  ArrowRight,
  Captions,
  Check,
  Clock,
  Cpu,
  Crop,
  Sparkles,
  Upload,
  Zap,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { HeroPreview } from "@/components/landing/hero-preview";
import { TrySampleButton } from "@/components/landing/try-sample-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const FEATURES = [
  {
    icon: Sparkles,
    title: "AI Hook Detection",
    description:
      "Word-level Whisper & Deepgram transcription paired with GPT-4o-mini / Gemini Flash to score and extract the top 3–5 viral moments (1–100).",
  },
  {
    icon: Crop,
    title: "9:16 Auto-Reframe",
    description:
      "Serverless FFmpeg workers convert 16:9 podcasts, webinars, and keynotes into crisp 1080×1920 vertical clips optimized for Shorts, Reels, and TikTok.",
  },
  {
    icon: Captions,
    title: "Dynamic Captions",
    description:
      "Real-time synchronized word-by-word caption editing in the browser with frame-accurate .ASS subtitle burn-in across 3 signature presets.",
  },
];

const WORKFLOW_STEPS = [
  {
    step: "01",
    icon: Upload,
    title: "Upload MP4 or Paste YouTube URL",
    description:
      "Direct-to-Cloudflare R2 presigned uploads handle multi-hundred-MB recordings without blocking API routes.",
  },
  {
    step: "02",
    icon: Cpu,
    title: "BullMQ + AI Pipeline Analyzes Hooks",
    description:
      "Background workers transcribe every word with timestamps and isolate high-retention hooks with transparent viral reasoning.",
  },
  {
    step: "03",
    icon: Zap,
    title: "Fine-Tune & Export 9:16 MP4",
    description:
      "Trim start/end ranges, edit transcript words live, pick Emerald Highlight or Classic White, and export ready-to-post MP4s.",
  },
];

const PRICING_PLANS = [
  {
    name: "Starter Free",
    price: "$0",
    cadence: "30 credit minutes included",
    description: "Test the full AI clipping pipeline and interactive workspace.",
    features: [
      "30 minutes of source video processing",
      "Instant Sample Project workspace",
      "All 3 burn-in caption styles",
      "1080×1920 MP4 export",
    ],
    ctaLabel: "Start Free",
    highlighted: false,
  },
  {
    name: "Creator Pro",
    price: "$19",
    cadence: "60 credit minutes / pack",
    description: "Built for solo creators, podcasters, and B2B founders.",
    features: [
      "60 minutes of AI hook detection",
      "Priority BullMQ worker queue",
      "Custom word-level transcript editing",
      "Zero watermarks & fast R2 CDN links",
    ],
    ctaLabel: "Open Dashboard",
    highlighted: true,
  },
  {
    name: "Growth Team",
    price: "$49",
    cadence: "200 credit minutes / pack",
    description: "For marketing agencies and content teams scaling daily output.",
    features: [
      "200 minutes of long-form processing",
      "Batch Export All MP4 clips",
      "Rollover minute credit ledger",
      "Stripe automated billing webhooks",
    ],
    ctaLabel: "Open Dashboard",
    highlighted: false,
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <BrandLogo />

          <nav className="hidden items-center gap-8 text-sm font-medium text-muted-foreground md:flex">
            <a href="#features" className="transition-colors hover:text-foreground">
              Features
            </a>
            <a href="#workflow" className="transition-colors hover:text-foreground">
              Workflow
            </a>
            <a href="#pricing" className="transition-colors hover:text-foreground">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-3">
            <Button asChild size="sm">
              <Link href="/dashboard">
                Open Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section className="border-b border-border bg-background py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-3xl text-center">
              <Badge variant="emerald" className="mb-4 px-3 py-1">
                B2B & Creator Short-Form Video Engine
              </Badge>
              <h1 className="text-4xl font-bold tracking-tight text-foreground sm:text-5xl lg:text-[3.25rem] lg:leading-[1.12]">
                Turn Long Videos Into Viral 9:16 Clips Automatically
              </h1>
              <p className="mt-5 text-base leading-relaxed text-muted-foreground sm:text-lg">
                ClipForge AI transforms webinars, podcasts, and founder talks into
                high-retention vertical shorts—combining AI hook scoring, automated
                9:16 FFmpeg reframing, and word-by-word burn-in captions.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <Button asChild size="lg">
                  <Link href="/dashboard">
                    Open Dashboard
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
                <TrySampleButton
                  label="Try Instant Sample Project"
                  size="lg"
                  variant="outline"
                />
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-6 text-xs font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-primary" />
                  30 free credit minutes on signup
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-primary" />
                  No credit card required
                </span>
              </div>
            </div>

            <div className="mx-auto mt-12 max-w-5xl">
              <HeroPreview />
            </div>
          </div>
        </section>

        {/* 3-Column Feature Grid */}
        <section id="features" className="border-b border-border bg-secondary/50 py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                Built for speed, accuracy, and studio-grade exports
              </h2>
              <p className="mt-3 text-sm text-muted-foreground sm:text-base">
                Every stage from direct R2 upload to FFmpeg burn-in runs on an
                observable, asynchronous worker pipeline.
              </p>
            </div>

            <div className="mt-12 grid gap-6 md:grid-cols-3">
              {FEATURES.map((feature) => {
                const Icon = feature.icon;
                return (
                  <Card key={feature.title} className="bg-background">
                    <CardHeader>
                      <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-primary">
                        <Icon className="h-5 w-5" />
                      </div>
                      <CardTitle>{feature.title}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm leading-relaxed text-muted-foreground">
                        {feature.description}
                      </p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* Workflow Section */}
        <section id="workflow" className="border-b border-border bg-background py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                From raw recording to ready-to-publish in three steps
              </h2>
            </div>

            <div className="mt-12 grid gap-6 md:grid-cols-3">
              {WORKFLOW_STEPS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.step}
                    className="rounded-xl border border-border bg-secondary/40 p-6"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-primary">
                        STEP {item.step}
                      </span>
                      <Icon className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <h3 className="mt-4 text-base font-semibold text-foreground">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Simple Credit Pricing */}
        <section id="pricing" className="bg-secondary/50 py-16 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                Simple per-minute credit pricing
              </h2>
              <p className="mt-3 text-sm text-muted-foreground sm:text-base">
                Pay only for the source video minutes you process. Re-rendering
                captions and trims inside the workspace is always free.
              </p>
            </div>

            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {PRICING_PLANS.map((plan) => (
                <Card
                  key={plan.name}
                  className={
                    plan.highlighted
                      ? "border-primary bg-background shadow-md ring-1 ring-primary/20"
                      : "bg-background"
                  }
                >
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle>{plan.name}</CardTitle>
                      {plan.highlighted && (
                        <Badge variant="emerald">Most Popular</Badge>
                      )}
                    </div>
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="text-3xl font-bold text-foreground">
                        {plan.price}
                      </span>
                      <span className="text-xs font-medium text-muted-foreground">
                        {plan.cadence}
                      </span>
                    </div>
                    <CardDescription className="pt-1">
                      {plan.description}
                    </CardDescription>
                  </CardHeader>

                  <CardContent>
                    <ul className="space-y-2.5 text-sm text-foreground">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>

                  <CardFooter>
                    <Button
                      asChild
                      variant={plan.highlighted ? "default" : "outline"}
                      className="w-full"
                    >
                      <Link href="/dashboard">{plan.ctaLabel}</Link>
                    </Button>
                  </CardFooter>
                </Card>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-background py-8">
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:flex-row sm:px-6 lg:px-8">
          <BrandLogo />
          <p>
            ClipForge AI • Production MVP built with Next.js 15, Drizzle ORM,
            Cloudflare R2, BullMQ & FFmpeg.
          </p>
        </div>
      </footer>
    </div>
  );
}
