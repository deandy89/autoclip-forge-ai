"use client";

import type { CaptionStyle, TranscriptWord } from "@/db/schema";
import { getActiveCaptionPhrase } from "@/lib/captions";
import { cn } from "@/lib/utils";

interface CaptionOverlayProps {
  words: TranscriptWord[];
  currentTimeSourceSeconds: number;
  captionStyle: CaptionStyle;
  className?: string;
}

/**
 * Renders live synchronized word-by-word animated captions inside a 9:16 preview player.
 */
export function CaptionOverlay({
  words,
  currentTimeSourceSeconds,
  captionStyle,
  className,
}: CaptionOverlayProps) {
  const phrase = getActiveCaptionPhrase(words, currentTimeSourceSeconds, 3);

  if (!phrase) {
    return null;
  }

  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-x-4 bottom-14 z-20 flex justify-center text-center",
        className
      )}
    >
      <div
        className={cn(
          "inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 px-3 py-1.5 transition-all",
          captionStyle === "minimal_box" &&
            "rounded-lg bg-slate-900/85 shadow-lg backdrop-blur-xs"
        )}
      >
        {phrase.words.map((item, idx) => {
          const isActive = idx === phrase.activeIndex;
          const displayWord =
            captionStyle === "hormozi_green"
              ? item.word.toUpperCase()
              : item.word;

          if (captionStyle === "hormozi_green") {
            return (
              <span
                key={`${item.start}-${idx}`}
                className={cn(
                  "text-lg font-black tracking-tight transition-transform duration-100 sm:text-xl",
                  "[text-shadow:0_2px_8px_rgba(0,0,0,0.9),0_0_2px_rgba(0,0,0,0.95)]",
                  isActive
                    ? "scale-110 text-emerald-400"
                    : "scale-100 text-white"
                )}
              >
                {displayWord}
              </span>
            );
          }

          if (captionStyle === "minimal_box") {
            return (
              <span
                key={`${item.start}-${idx}`}
                className={cn(
                  "text-base font-bold tracking-tight transition-colors duration-100 sm:text-lg",
                  isActive ? "text-emerald-400" : "text-white"
                )}
              >
                {displayWord}
              </span>
            );
          }

          // clean_white
          return (
            <span
              key={`${item.start}-${idx}`}
              className={cn(
                "text-base font-semibold tracking-normal transition-all duration-100 sm:text-lg",
                "[text-shadow:0_2px_6px_rgba(15,23,42,0.95)]",
                isActive ? "scale-105 font-bold text-white" : "text-slate-200"
              )}
            >
              {displayWord}
            </span>
          );
        })}
      </div>
    </div>
  );
}
