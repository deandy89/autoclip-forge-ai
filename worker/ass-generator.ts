import type { CaptionStyle, TranscriptWord } from "../src/db/schema";
import { groupWordsIntoChunks } from "../src/lib/captions";

const ASS_PLAY_RES_X = 1080;
const ASS_PLAY_RES_Y = 1920;

/**
 * Formats seconds into ASS timestamp format H:MM:SS.cc (centiseconds).
 */
export function formatAssTimestamp(seconds: number): string {
  const totalCentis = Math.max(0, Math.round(seconds * 100));
  const hours = Math.floor(totalCentis / 360000);
  const minutes = Math.floor((totalCentis % 360000) / 6000);
  const secs = Math.floor((totalCentis % 6000) / 100);
  const centis = totalCentis % 100;

  return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(centis).padStart(2, "0")}`;
}

/**
 * Escapes special ASS control sequences inside caption word text.
 */
function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/\r?\n/g, " ")
    .trim();
}

function getStyleHeader(style: CaptionStyle): string {
  // ASS color format: &HAABBGGRR
  // Emerald #10B981 => &H0081B910, Dark Slate #0F172A => &H002A170F, White => &H00FFFFFF
  switch (style) {
    case "hormozi_green":
      return [
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,DejaVu Sans,68,&H00FFFFFF,&H0081B910,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,5,3,2,70,70,340,1",
      ].join("\n");

    case "clean_white":
      return [
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,DejaVu Sans,54,&H00F8FAFC,&H00FFFFFF,&H002A170F,&H64000000,-1,0,0,0,100,100,0,0,1,3,2,2,80,80,310,1",
      ].join("\n");

    case "minimal_box":
      return [
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
        "Style: Default,DejaVu Sans,52,&H00FFFFFF,&H0081B910,&HAA2A170F,&HAA2A170F,-1,0,0,0,100,100,0,0,3,16,0,2,80,80,320,1",
      ].join("\n");
  }
}

function formatPhraseForActiveWord(
  chunkWords: TranscriptWord[],
  activeIndex: number,
  style: CaptionStyle
): string {
  return chunkWords
    .map((item, idx) => {
      const baseWord =
        style === "hormozi_green"
          ? escapeAssText(item.word).toUpperCase()
          : escapeAssText(item.word);

      if (idx === activeIndex) {
        if (style === "hormozi_green") {
          return `{\\c&H0081B910&\\fscx112\\fscy112\\t(0,90,\\fscx100\\fscy100)}${baseWord}{\\r}`;
        }
        if (style === "minimal_box") {
          return `{\\c&H0081B910&\\b1}${baseWord}{\\r}`;
        }
        // clean_white
        return `{\\c&H00FFFFFF&\\b1\\fscx105\\fscy105}${baseWord}{\\r}`;
      }

      if (style === "clean_white") {
        return `{\\c&H00D5C8BE&}${baseWord}{\\r}`;
      }

      return baseWord;
    })
    .join(" ");
}

/**
 * Generates an Advanced SubStation Alpha (.ass) subtitle document synchronized to clip-relative time.
 */
export function generateAssSubtitles(params: {
  transcriptWords: TranscriptWord[];
  clipStartTime: number;
  clipEndTime: number;
  captionStyle: CaptionStyle;
  title?: string;
}): string {
  const { transcriptWords, clipStartTime, clipEndTime, captionStyle, title } =
    params;

  const clipDuration = Math.max(0.5, clipEndTime - clipStartTime);

  // Filter words overlapping the trimmed clip range, rebase to clip-relative time, and ensure monotonic starts
  const clipRelativeWords: TranscriptWord[] = [];
  let minAllowedStart = 0;

  for (const w of transcriptWords) {
    if (w.end <= clipStartTime || w.start >= clipEndTime) continue;
    const text = w.word.trim();
    if (!text) continue;

    const rawStart = Math.max(minAllowedStart, w.start - clipStartTime);
    if (rawStart >= clipDuration) break;

    const rawEnd = Math.min(
      clipDuration,
      Math.max(rawStart + 0.05, w.end - clipStartTime)
    );
    clipRelativeWords.push({ word: text, start: rawStart, end: rawEnd });
    minAllowedStart = rawStart + 0.02;
  }

  const chunks = groupWordsIntoChunks(clipRelativeWords, 3);
  const timelineEntries: Array<{
    start: number;
    idealEnd: number;
    lineText: string;
  }> = [];

  for (const chunkWords of chunks) {
    for (let i = 0; i < chunkWords.length; i++) {
      const word = chunkWords[i];
      const nextWordInChunk = chunkWords[i + 1];
      const idealEnd = nextWordInChunk
        ? Math.min(word.end + 0.12, Math.max(word.end, nextWordInChunk.start))
        : Math.min(clipDuration, word.end + 0.08);

      timelineEntries.push({
        start: word.start,
        idealEnd,
        lineText: formatPhraseForActiveWord(chunkWords, i, captionStyle),
      });
    }
  }

  // Strictly prevent consecutive ASS Dialogue events from overlapping (even after centisecond rounding)
  const events: string[] = [];
  for (let i = 0; i < timelineEntries.length; i++) {
    const entry = timelineEntries[i];
    const nextEntry = timelineEntries[i + 1];

    const startCentis = Math.max(0, Math.round(entry.start * 100));
    const maxEndCentis = nextEntry
      ? Math.max(startCentis, Math.round(nextEntry.start * 100))
      : Math.round(clipDuration * 100);
    const idealEndCentis = Math.round(entry.idealEnd * 100);
    const clampedEndCentis = Math.min(
      maxEndCentis,
      Math.max(startCentis + 2, idealEndCentis)
    );

    if (clampedEndCentis <= startCentis) continue;

    const startSec = startCentis / 100;
    const endSec = clampedEndCentis / 100;
    events.push(
      `Dialogue: 0,${formatAssTimestamp(startSec)},${formatAssTimestamp(endSec)},Default,,0,0,0,,${entry.lineText}`
    );
  }

  const header = [
    "[Script Info]",
    `Title: ${escapeAssText(title ?? "ClipForge AI Captions")}`,
    "ScriptType: v4.00+",
    `PlayResX: ${ASS_PLAY_RES_X}`,
    `PlayResY: ${ASS_PLAY_RES_Y}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    getStyleHeader(captionStyle),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events,
    "",
  ];

  return header.join("\n");
}
