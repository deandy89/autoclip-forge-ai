import type { CaptionStyle, TranscriptWord } from "@/db/schema";

export interface CaptionStyleOption {
  id: CaptionStyle;
  label: string;
  description: string;
  sampleWords: string[];
}

export const CAPTION_STYLE_OPTIONS: CaptionStyleOption[] = [
  {
    id: "hormozi_green",
    label: "Emerald Highlight",
    description: "Bold uppercase impact font with live emerald word emphasis.",
    sampleWords: ["NINETY", "PERCENT", "FAIL"],
  },
  {
    id: "clean_white",
    label: "Classic White",
    description: "Editorial sans-serif captions with crisp drop shadow.",
    sampleWords: ["Start", "with", "one", "workflow"],
  },
  {
    id: "minimal_box",
    label: "Bold Pop",
    description: "High-contrast slate pill backdrop with active emerald word.",
    sampleWords: ["Double", "your", "inbound", "demos"],
  },
];

export function getCaptionStyleLabel(style: CaptionStyle): string {
  return (
    CAPTION_STYLE_OPTIONS.find((opt) => opt.id === style)?.label ??
    "Emerald Highlight"
  );
}

/**
 * Groups transcript words into short 3-word (or pause/sentence-delimited) phrases for 9:16 readability.
 */
export function groupWordsIntoChunks(
  words: TranscriptWord[],
  maxWordsPerChunk = 3
): TranscriptWord[][] {
  if (words.length === 0) return [];

  const chunks: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const prev = current[current.length - 1];
    const gap = prev ? word.start - prev.end : 0;
    const endsSentence = prev ? /[.!?]$/.test(prev.word) : false;

    if (
      current.length >= maxWordsPerChunk ||
      (current.length > 0 && (gap > 0.6 || endsSentence))
    ) {
      chunks.push(current);
      current = [];
    }
    current.push(word);
  }
  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

/**
 * Finds the active 3-word caption chunk and active word index for a given timestamp.
 */
export function getActiveCaptionPhrase(
  words: TranscriptWord[],
  sourceTimeSeconds: number,
  chunkSize = 3
): { words: TranscriptWord[]; activeIndex: number } | null {
  const chunks = groupWordsIntoChunks(words, chunkSize);
  if (chunks.length === 0) return null;

  for (const chunk of chunks) {
    const chunkStart = chunk[0].start;
    const chunkEnd = chunk[chunk.length - 1].end + 0.2;

    if (sourceTimeSeconds >= chunkStart && sourceTimeSeconds <= chunkEnd) {
      let activeIndex = chunk.findIndex(
        (w) => sourceTimeSeconds >= w.start && sourceTimeSeconds <= w.end + 0.08
      );
      if (activeIndex === -1) {
        activeIndex = chunk.reduce((bestIdx, w, idx) => {
          const bestDiff = Math.abs(chunk[bestIdx].start - sourceTimeSeconds);
          const currDiff = Math.abs(w.start - sourceTimeSeconds);
          return currDiff < bestDiff ? idx : bestIdx;
        }, 0);
      }
      return { words: chunk, activeIndex };
    }
  }

  return null;
}
