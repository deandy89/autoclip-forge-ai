"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, Flame, Monitor, Smartphone } from "lucide-react";
import type { CaptionStyle } from "@/db/schema";
import { CAPTION_STYLE_OPTIONS } from "@/lib/captions";
import { cn } from "@/lib/utils";

const DEMO_PHRASE = ["Ninety", "percent", "of", "AI", "startups", "miss", "this", "hook."];

export function HeroPreview() {
  const [activeStyle, setActiveStyle] = useState<CaptionStyle>("hormozi_green");
  const [activeWordIdx, setActiveWordIdx] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setActiveWordIdx((prev) => (prev + 1) % DEMO_PHRASE.length);
    }, 520);
    return () => clearInterval(timer);
  }, []);

  const chunkStart = Math.floor(activeWordIdx / 3) * 3;
  const visibleWords = DEMO_PHRASE.slice(chunkStart, chunkStart + 3);
  const localActiveIdx = activeWordIdx - chunkStart;

  return (
    <div className="rounded-2xl border border-border bg-secondary/70 p-4 shadow-sm sm:p-6">
      {/* Preview Top Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <Flame className="h-3.5 w-3.5 text-emerald-600" />
            Viral Score: 94
          </span>
          <span className="hidden text-xs font-medium text-muted-foreground sm:inline">
            Hook detected at 00:42 • 16:9 → 9:16 Auto-Reframe
          </span>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-border bg-background p-1">
          {CAPTION_STYLE_OPTIONS.map((style) => (
            <button
              key={style.id}
              type="button"
              onClick={() => setActiveStyle(style.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                activeStyle === style.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {style.label}
            </button>
          ))}
        </div>
      </div>

      {/* 16:9 -> 9:16 Transformation Stage */}
      <div className="grid items-center gap-5 md:grid-cols-[1.25fr_auto_0.85fr]">
        {/* Source 16:9 Horizontal Frame */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Monitor className="h-3.5 w-3.5" />
              Original Source (16:9)
            </span>
            <span className="font-mono">1920 × 1080</span>
          </div>
          <div className="relative aspect-video overflow-hidden rounded-xl border border-border bg-slate-900">
            {/* Simulated studio scene */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_30%,#1e293b,#0f172a)]" />
            <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-slate-950/90 to-transparent" />

            {/* Speaker silhouette */}
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex flex-col items-center">
                <div className="h-12 w-12 rounded-full border-2 border-slate-600 bg-slate-700" />
                <div className="mt-1.5 h-16 w-24 rounded-t-3xl border-t-2 border-slate-600 bg-slate-800" />
              </div>
            </div>

            {/* Active 9:16 Crop Bounding Box */}
            <div className="absolute inset-y-2 left-1/2 w-[31%] -translate-x-1/2 rounded-lg border-2 border-emerald-400 bg-emerald-500/10 shadow-[0_0_0_9999px_rgba(15,23,42,0.48)]">
              <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 rounded-b bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                9:16 Crop
              </span>
            </div>

            {/* Waveform bar */}
            <div className="absolute inset-x-4 bottom-2.5 flex items-center gap-1">
              {Array.from({ length: 28 }).map((_, idx) => (
                <div
                  key={idx}
                  className={cn(
                    "h-2 flex-1 rounded-full transition-colors",
                    idx >= 9 && idx <= 19 ? "bg-emerald-400" : "bg-slate-600/70"
                  )}
                  style={{
                    height: `${6 + ((idx * 7) % 10)}px`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Arrow Connector */}
        <div className="hidden flex-col items-center justify-center gap-1 md:flex">
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-primary">
            <ArrowRight className="h-4 w-4" />
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            FFmpeg
          </span>
        </div>

        {/* Vertical 9:16 Output Clip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <Smartphone className="h-3.5 w-3.5 text-primary" />
              Viral Short (9:16)
            </span>
            <span className="font-mono">1080 × 1920</span>
          </div>

          <div className="mx-auto w-full max-w-[210px]">
            <div className="relative aspect-[9/16] overflow-hidden rounded-2xl border-2 border-slate-900 bg-slate-950 shadow-lg">
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_28%,#1e293b,#020617)]" />

              {/* Top Score Badge */}
              <div className="absolute left-3 right-3 top-3 flex items-center justify-between">
                <span className="rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-bold text-white">
                  SCORE 94
                </span>
                <span className="rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                  0:45
                </span>
              </div>

              {/* Centered reframed subject */}
              <div className="absolute inset-0 flex items-center justify-center pb-8">
                <div className="flex flex-col items-center">
                  <div className="h-16 w-16 rounded-full border-2 border-emerald-400/50 bg-slate-700" />
                  <div className="mt-2 h-24 w-32 rounded-t-[2rem] border-t-2 border-slate-600 bg-slate-800" />
                </div>
              </div>

              {/* Live Animated Caption Preview */}
              <div className="absolute inset-x-3 bottom-8 flex justify-center text-center">
                <div
                  className={cn(
                    "inline-flex flex-wrap items-center justify-center gap-x-1.5 px-2.5 py-1",
                    activeStyle === "minimal_box" && "rounded-md bg-slate-900/90"
                  )}
                >
                  {visibleWords.map((word, idx) => {
                    const isActive = idx === localActiveIdx;
                    const text =
                      activeStyle === "hormozi_green"
                        ? word.toUpperCase()
                        : word;

                    return (
                      <span
                        key={`${word}-${idx}`}
                        className={cn(
                          "transition-all duration-100",
                          activeStyle === "hormozi_green" &&
                            "text-sm font-black [text-shadow:0_2px_6px_rgba(0,0,0,0.95)]",
                          activeStyle === "clean_white" &&
                            "text-xs font-semibold [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]",
                          activeStyle === "minimal_box" && "text-xs font-bold",
                          isActive
                            ? activeStyle === "clean_white"
                              ? "scale-105 font-bold text-white"
                              : "scale-110 text-emerald-400"
                            : "text-slate-100"
                        )}
                      >
                        {text}
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Ready footer */}
              <div className="absolute inset-x-3 bottom-2.5 flex items-center justify-center gap-1 text-[10px] font-medium text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                Burn-in .ASS Ready
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
