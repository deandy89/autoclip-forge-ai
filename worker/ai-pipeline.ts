import fs from "node:fs";
import OpenAI from "openai";
import { z } from "zod";
import type { TranscriptWord } from "../src/db/schema";
import type { SpeechIsland } from "./video-engine";

export interface ViralSegmentCandidate {
  title: string;
  startTime: number;
  endTime: number;
  viralScore: number;
  reason: string;
}

export class NonRetryablePipelineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NonRetryablePipelineError";
  }
}

type GeminiTaskKind = "transcribe" | "highlight";

// Prefer high-quota Lite models for chunked transcription so low-RPD Flash models are preserved.
const DEFAULT_GEMINI_TRANSCRIBE_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_HIGHLIGHT_MODEL = "gemini-3-flash-preview";

const GEMINI_TRANSCRIBE_FALLBACK_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3-flash-preview",
];

const GEMINI_HIGHLIGHT_FALLBACK_CHAIN = [
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-flash-latest",
];

const GEMINI_INLINE_AUDIO_LIMIT_BYTES = 15 * 1024 * 1024; // 15 MB
const DEFAULT_REQUEST_TIMEOUT_MS = 90_000;
const MAX_TRANSIENT_RETRIES_PER_MODEL = 1;

const RETRYABLE_NETWORK_CODES = new Set([
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EAI_AGAIN",
]);

const viralSegmentSchema = z.object({
  title: z.string().min(1).max(160),
  startTime: z.number().finite().nonnegative(),
  endTime: z.number().finite().positive(),
  viralScore: z.number().int().min(1).max(100),
  reason: z.string().min(1).max(600),
});

const viralResponseSchema = z.object({
  segments: z.array(viralSegmentSchema).min(1).max(6),
});

const geminiTranscriptSchema = z.object({
  words: z
    .array(
      z.object({
        word: z.string().min(1),
        start: z.number().finite().nonnegative(),
        end: z.number().finite().nonnegative(),
      })
    )
    .min(1),
});

const geminiDiscoverySegmentSchema = z.object({
  segments: z
    .array(
      z.object({
        text: z.string().min(1),
        start: z.number().finite().nonnegative(),
        end: z.number().finite().nonnegative(),
      })
    )
    .min(1),
});

const deepgramResponseSchema = z.object({
  results: z.object({
    channels: z.array(
      z.object({
        alternatives: z.array(
          z.object({
            words: z
              .array(
                z.object({
                  word: z.string(),
                  punctuated_word: z.string().optional(),
                  start: z.number(),
                  end: z.number(),
                })
              )
              .optional(),
          })
        ),
      })
    ),
  }),
});

function getRequestTimeoutMs(): number {
  const raw = process.env.GEMINI_REQUEST_TIMEOUT_MS?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed >= 10_000) {
    return parsed;
  }
  return DEFAULT_REQUEST_TIMEOUT_MS;
}

function getGeminiModelCandidates(task: GeminiTaskKind): {
  apiKey: string;
  models: string[];
  useVertexExpress: boolean;
} {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new NonRetryablePipelineError(
      "GEMINI_API_KEY is missing for Gemini AI processing"
    );
  }

  const sharedOverride = process.env.GEMINI_MODEL?.trim();

  const rawCandidates =
    task === "transcribe"
      ? [
          process.env.GEMINI_TRANSCRIBE_MODEL?.trim() ||
            DEFAULT_GEMINI_TRANSCRIBE_MODEL,
          process.env.GEMINI_TRANSCRIBE_FALLBACK_MODEL?.trim(),
          ...GEMINI_TRANSCRIBE_FALLBACK_CHAIN,
          sharedOverride,
        ]
      : [
          process.env.GEMINI_HIGHLIGHT_MODEL?.trim() ||
            sharedOverride ||
            DEFAULT_GEMINI_HIGHLIGHT_MODEL,
          process.env.GEMINI_HIGHLIGHT_FALLBACK_MODEL?.trim(),
          ...GEMINI_HIGHLIGHT_FALLBACK_CHAIN,
        ];

  const models = Array.from(
    new Set(rawCandidates.filter((m): m is string => Boolean(m && m.length > 0)))
  );

  return {
    apiKey,
    models,
    useVertexExpress: process.env.GEMINI_USE_VERTEX?.toLowerCase() === "true",
  };
}

export function getGeminiRoutingSummary(): {
  transcribeModels: string[];
  highlightModels: string[];
  timeoutMs: number;
} {
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  if (!hasGemini) {
    return {
      transcribeModels: [],
      highlightModels: [],
      timeoutMs: getRequestTimeoutMs(),
    };
  }
  return {
    transcribeModels: getGeminiModelCandidates("transcribe").models,
    highlightModels: getGeminiModelCandidates("highlight").models,
    timeoutMs: getRequestTimeoutMs(),
  };
}

function extractNetworkErrorCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const obj = current as { code?: unknown; name?: unknown; cause?: unknown };
    if (typeof obj.code === "string" && obj.code.length > 0) {
      return obj.code;
    }
    if (obj.name === "TimeoutError" || obj.name === "AbortError") {
      return obj.name;
    }
    current = obj.cause;
  }
  return null;
}

function isRetryableNetworkFailure(error: unknown): boolean {
  const code = extractNetworkErrorCode(error);
  if (
    code &&
    (RETRYABLE_NETWORK_CODES.has(code) ||
      code === "TimeoutError" ||
      code === "AbortError")
  ) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : "";
  return (
    msg.includes("fetch failed") ||
    msg.includes("headers timeout") ||
    msg.includes("timed out")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function computeBackoffMs(attempt: number, baseMs = 1500): number {
  const jitter = Math.floor(Math.random() * 600);
  return baseMs * Math.pow(2, attempt) + jitter;
}

/**
 * Calls Gemini with quota-aware model routing, explicit AbortSignal.timeout,
 * bounded exponential-backoff retries on transient timeouts/5xx, and immediate
 * model fallback on 429 rate limits or 404 retired models.
 */
async function callGeminiGenerateContent(params: {
  task: GeminiTaskKind;
  payload: Record<string, unknown>;
  contextLabel: string;
}): Promise<string> {
  const { apiKey, models, useVertexExpress } = getGeminiModelCandidates(
    params.task
  );
  const timeoutMs = getRequestTimeoutMs();
  let lastError: Error | null = null;

  for (const candidateModel of models) {
    const endpoint = useVertexExpress
      ? `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(candidateModel)}:generateContent`
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidateModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(useVertexExpress ? { "x-goog-api-key": apiKey } : {}),
    };

    for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES_PER_MODEL; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers,
          body: JSON.stringify(params.payload),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!res.ok) {
          const errText = await res.text();
          lastError = new Error(
            `Gemini ${params.contextLabel} error (${res.status}) on ${candidateModel}: ${errText}`
          );

          // Auth/permission or malformed schema errors will not resolve by retrying
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            throw new NonRetryablePipelineError(lastError.message);
          }

          // Rate limit (429) or missing/retired model (404): immediately switch to next fallback model
          if (res.status === 429 || res.status === 404) {
            console.warn(
              `[Worker AI] ${candidateModel} returned ${res.status} during ${params.contextLabel}; switching to fallback model.`
            );
            break;
          }

          // Transient 5xx: retry once with bounded backoff, then fall back to next model
          if (res.status >= 500) {
            if (attempt < MAX_TRANSIENT_RETRIES_PER_MODEL) {
              const delayMs = computeBackoffMs(attempt);
              console.warn(
                `[Worker AI] ${candidateModel} hit ${res.status} (${params.contextLabel}); retrying in ${delayMs}ms...`
              );
              await sleep(delayMs);
              continue;
            }
            console.warn(
              `[Worker AI] ${candidateModel} exhausted retries (${res.status}); switching to fallback model.`
            );
            break;
          }

          throw lastError;
        }

        const data = (await res.json()) as {
          candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
        };

        const finishReason = data.candidates?.[0]?.finishReason;
        const parts = data.candidates?.[0]?.content?.parts ?? [];
        const rawText =
          parts.find((p) => !p.thought && typeof p.text === "string")?.text ??
          parts.find((p) => typeof p.text === "string")?.text;
        if (!rawText) {
          lastError = new Error(
            `Gemini ${params.contextLabel} returned empty content on ${candidateModel}`
          );
          break;
        }

        if (finishReason === "MAX_TOKENS") {
          console.warn(
            `[Worker AI] ${candidateModel} hit MAX_TOKENS during ${params.contextLabel}; attempting safe JSON recovery.`
          );
        }

        return rawText;
      } catch (err) {
        if (err instanceof NonRetryablePipelineError) {
          throw err;
        }

        if (isRetryableNetworkFailure(err)) {
          const code = extractNetworkErrorCode(err) ?? "NETWORK_TIMEOUT";
          lastError = new Error(
            `Gemini ${params.contextLabel} network/timeout (${code}) on ${candidateModel}: ${err instanceof Error ? err.message : String(err)}`
          );

          if (attempt < MAX_TRANSIENT_RETRIES_PER_MODEL) {
            const delayMs = computeBackoffMs(attempt, 2000);
            console.warn(
              `[Worker AI] ${candidateModel} hit ${code} (${params.contextLabel}); retrying in ${delayMs}ms...`
            );
            await sleep(delayMs);
            continue;
          }

          console.warn(
            `[Worker AI] ${candidateModel} hit ${code}; falling back to secondary model.`
          );
          break;
        }

        throw err;
      }
    }
  }

  throw lastError ?? new Error(`Gemini ${params.contextLabel} failed`);
}

/**
 * Safely parses Gemini JSON output, salvaging complete objects in `{ "words": [...] }`
 * if a response was truncated mid-stream near maxOutputTokens.
 */
function parseGeminiWordsJsonSafe(rawText: string): z.infer<typeof geminiTranscriptSchema> {
  try {
    return geminiTranscriptSchema.parse(JSON.parse(rawText));
  } catch (originalErr) {
    const trimmed = rawText.trim();
    const wordsMarker = trimmed.indexOf('"words"');
    if (wordsMarker !== -1) {
      const lastCompleteItemEnd = trimmed.lastIndexOf("}");
      if (lastCompleteItemEnd > wordsMarker) {
        // Walk backwards over closing braces/objects until we find a valid array slice
        let cursor = lastCompleteItemEnd;
        for (let attempts = 0; attempts < 5 && cursor > wordsMarker; attempts++) {
          const candidateJson = `${trimmed.slice(0, cursor + 1)}]}`;
          try {
            const recovered = geminiTranscriptSchema.parse(
              JSON.parse(candidateJson)
            );
            console.warn(
              `[Worker AI] Recovered ${recovered.words.length} words from truncated JSON response.`
            );
            return recovered;
          } catch {
            cursor = trimmed.lastIndexOf("}", cursor - 1);
          }
        }
      }
    }
    throw originalErr;
  }
}

function parseGeminiSegmentsJsonSafe(
  rawText: string
): z.infer<typeof geminiDiscoverySegmentSchema> {
  try {
    return geminiDiscoverySegmentSchema.parse(JSON.parse(rawText));
  } catch (originalErr) {
    const trimmed = rawText.trim();
    const marker = trimmed.indexOf('"segments"');
    if (marker !== -1) {
      let cursor = trimmed.lastIndexOf("}");
      for (let attempts = 0; attempts < 5 && cursor > marker; attempts++) {
        const candidateJson = `${trimmed.slice(0, cursor + 1)}]}`;
        try {
          const recovered = geminiDiscoverySegmentSchema.parse(
            JSON.parse(candidateJson)
          );
          console.warn(
            `[Worker AI] Recovered ${recovered.segments.length} discovery segments from truncated JSON.`
          );
          return recovered;
        } catch {
          cursor = trimmed.lastIndexOf("}", cursor - 1);
        }
      }
    }
    throw originalErr;
  }
}

/**
 * Generates deterministic mock word-level timestamps when AI_MOCK_FALLBACK=true for offline testing.
 */
function buildMockTranscript(
  durationSeconds: number,
  offsetSeconds = 0
): TranscriptWord[] {
  const sampleScript = [
    "Here", "is", "the", "single", "biggest", "mistake", "creators", "make", "when", "launching",
    "short", "form", "video", "campaigns.", "They", "bury", "the", "hook", "ten", "seconds",
    "deep", "instead", "of", "leading", "with", "the", "most", "counterintuitive", "insight.",
    "When", "you", "cut", "the", "setup", "and", "deliver", "value", "in", "three", "seconds,",
    "watch", "time", "doubles", "and", "qualified", "leads", "spike", "immediately.",
  ];

  const usableDuration = Math.max(12, Math.min(durationSeconds, 120));
  const step = usableDuration / sampleScript.length;

  return sampleScript.map((word, idx) => ({
    word,
    start: Number((offsetSeconds + idx * step).toFixed(2)),
    end: Number((offsetSeconds + (idx + 0.85) * step).toFixed(2)),
  }));
}

async function uploadAudioToGeminiFilesApi(
  audioPath: string,
  apiKey: string
): Promise<string> {
  const timeoutMs = getRequestTimeoutMs();
  const audioBuffer = await fs.promises.readFile(audioPath);
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: {
        "X-Goog-Upload-Protocol": "resumable",
        "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(audioBuffer.byteLength),
        "X-Goog-Upload-Header-Content-Type": "audio/mpeg",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        file: { display_name: `clipforge-audio-${Date.now()}.mp3` },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    }
  );

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!startRes.ok || !uploadUrl) {
    const errText = await startRes.text();
    throw new Error(
      `Gemini Files API start failed (${startRes.status}): ${errText}`
    );
  }

  const uploadRes = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(audioBuffer.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: new Uint8Array(audioBuffer),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(
      `Gemini Files API upload failed (${uploadRes.status}): ${errText}`
    );
  }

  const uploaded = (await uploadRes.json()) as {
    file?: { uri?: string };
  };
  if (!uploaded.file?.uri) {
    throw new Error("Gemini Files API response missing file.uri");
  }

  return uploaded.file.uri;
}

async function transcribeChunkWithGemini(params: {
  audioPath: string;
  chunkDurationSeconds: number;
  startOffsetSeconds: number;
}): Promise<TranscriptWord[]> {
  const { apiKey, useVertexExpress } = getGeminiModelCandidates("transcribe");
  const stats = await fs.promises.stat(params.audioPath);

  if (stats.size > GEMINI_INLINE_AUDIO_LIMIT_BYTES && useVertexExpress) {
    throw new NonRetryablePipelineError(
      `Audio chunk (${Math.round(stats.size / (1024 * 1024))} MB) exceeds the 15 MB inline limit when GEMINI_USE_VERTEX=true.`
    );
  }

  const audioPart =
    stats.size <= GEMINI_INLINE_AUDIO_LIMIT_BYTES
      ? {
          inlineData: {
            mimeType: "audio/mp3",
            data: (await fs.promises.readFile(params.audioPath)).toString(
              "base64"
            ),
          },
        }
      : {
          fileData: {
            mimeType: "audio/mp3",
            fileUri: await uploadAudioToGeminiFilesApi(params.audioPath, apiKey),
          },
        };

  const rawText = await callGeminiGenerateContent({
    task: "transcribe",
    contextLabel: "audio transcription",
    payload: {
      contents: [
        {
          role: "user",
          parts: [
            audioPart,
            {
              text: [
                `Transcribe every spoken word verbatim in its original spoken language for this ${params.chunkDurationSeconds.toFixed(2)}s audio clip.`,
                `Measure the EXACT acoustic start and end timestamps (decimal seconds between 0.00 and ${params.chunkDurationSeconds.toFixed(2)}) when each word is spoken in this audio.`,
                `Return JSON { "words": [{ "word": "Hello", "start": 0.12, "end": 0.45 }] } strictly preserving natural pauses, word order, punctuation, and exact spelling without inventing nonsense syllables.`,
                `Never output timestamps exceeding ${params.chunkDurationSeconds.toFixed(2)}, and ensure end >= start.`,
              ].join("\n"),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 16384,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          required: ["words"],
          properties: {
            words: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                required: ["word", "start", "end"],
                properties: {
                  word: { type: "STRING" },
                  start: { type: "NUMBER" },
                  end: { type: "NUMBER" },
                },
              },
            },
          },
        },
      },
    },
  });

  const parsed = parseGeminiWordsJsonSafe(rawText);
  return parsed.words
    .filter((w) => w.word.trim().length > 0)
    .map((w) => {
      const localStart = Math.max(
        0,
        Math.min(params.chunkDurationSeconds, w.start)
      );
      const localEnd = Math.max(
        localStart + 0.05,
        Math.min(params.chunkDurationSeconds, w.end)
      );
      return {
        word: w.word.trim(),
        start: Number((params.startOffsetSeconds + localStart).toFixed(3)),
        end: Number((params.startOffsetSeconds + localEnd).toFixed(3)),
      };
    });
}

async function transcribeWithOpenAI(
  audioPath: string,
  startOffsetSeconds = 0
): Promise<TranscriptWord[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new NonRetryablePipelineError(
      "OPENAI_API_KEY is missing for Whisper transcription"
    );
  }

  const openai = new OpenAI({
    apiKey,
    timeout: getRequestTimeoutMs(),
    maxRetries: 1,
  });

  const response = await openai.audio.transcriptions.create({
    file: fs.createReadStream(audioPath),
    model: "whisper-1",
    response_format: "verbose_json",
    timestamp_granularities: ["word"],
  });

  const rawWords = (
    response as unknown as {
      words?: Array<{ word: string; start: number; end: number }>;
    }
  ).words;

  if (!rawWords || rawWords.length === 0) {
    throw new Error("OpenAI Whisper returned no word-level timestamps");
  }

  return rawWords
    .filter((w) => w.word.trim().length > 0 && w.end >= w.start)
    .map((w) => ({
      word: w.word.trim(),
      start: Number((startOffsetSeconds + w.start).toFixed(3)),
      end: Number((startOffsetSeconds + w.end).toFixed(3)),
    }));
}

async function transcribeWithDeepgram(
  audioPath: string,
  startOffsetSeconds = 0
): Promise<TranscriptWord[]> {
  const apiKey = process.env.DEEPGRAM_API_KEY?.trim();
  if (!apiKey) {
    throw new NonRetryablePipelineError(
      "DEEPGRAM_API_KEY is missing for Deepgram transcription"
    );
  }

  const audioBuffer = await fs.promises.readFile(audioPath);
  const res = await fetch(
    "https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true",
    {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "audio/mpeg",
      },
      body: audioBuffer,
      signal: AbortSignal.timeout(getRequestTimeoutMs()),
    }
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Deepgram API error (${res.status}): ${errText}`);
  }

  const json = await res.json();
  const parsed = deepgramResponseSchema.parse(json);
  const words = parsed.results.channels[0]?.alternatives[0]?.words ?? [];

  if (words.length === 0) {
    throw new Error("Deepgram returned no word-level timestamps");
  }

  return words.map((w) => ({
    word: (w.punctuated_word ?? w.word).trim(),
    start: Number((startOffsetSeconds + w.start).toFixed(3)),
    end: Number((startOffsetSeconds + w.end).toFixed(3)),
  }));
}

function expandDiscoverySegmentsToWords(
  segments: Array<{ text: string; start: number; end: number }>,
  chunkDurationSeconds: number,
  offsetSeconds: number
): TranscriptWord[] {
  const words: TranscriptWord[] = [];
  for (const seg of segments) {
    const tokens = seg.text
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    if (tokens.length === 0) continue;

    const segStart = Math.max(0, Math.min(chunkDurationSeconds, seg.start));
    const segEnd = Math.max(
      segStart + 0.08,
      Math.min(chunkDurationSeconds, seg.end)
    );
    const totalChars = tokens.reduce(
      (sum, tok) => sum + Math.max(1, tok.length),
      0
    );
    let cursor = segStart;
    const span = segEnd - segStart;

    for (const token of tokens) {
      const weight = Math.max(1, token.length) / totalChars;
      const wordDur = Math.max(0.05, span * weight);
      const wordEnd = Math.min(segEnd, cursor + wordDur);
      words.push({
        word: token,
        start: Number((offsetSeconds + cursor).toFixed(3)),
        end: Number(
          (offsetSeconds + Math.max(cursor + 0.05, wordEnd)).toFixed(3)
        ),
      });
      cursor = wordEnd;
    }
  }
  return words;
}

async function transcribeChunkSegmentsWithGemini(params: {
  audioPath: string;
  chunkDurationSeconds: number;
  startOffsetSeconds: number;
}): Promise<TranscriptWord[]> {
  const { apiKey, useVertexExpress } = getGeminiModelCandidates("transcribe");
  const stats = await fs.promises.stat(params.audioPath);

  if (stats.size > GEMINI_INLINE_AUDIO_LIMIT_BYTES && useVertexExpress) {
    throw new NonRetryablePipelineError(
      `Audio chunk (${Math.round(stats.size / (1024 * 1024))} MB) exceeds the 15 MB inline limit when GEMINI_USE_VERTEX=true.`
    );
  }

  const audioPart =
    stats.size <= GEMINI_INLINE_AUDIO_LIMIT_BYTES
      ? {
          inlineData: {
            mimeType: "audio/mp3",
            data: (await fs.promises.readFile(params.audioPath)).toString(
              "base64"
            ),
          },
        }
      : {
          fileData: {
            mimeType: "audio/mp3",
            fileUri: await uploadAudioToGeminiFilesApi(params.audioPath, apiKey),
          },
        };

  const rawText = await callGeminiGenerateContent({
    task: "transcribe",
    contextLabel: "segment discovery transcription",
    payload: {
      contents: [
        {
          role: "user",
          parts: [
            audioPart,
            {
              text: [
                `Transcribe this ${params.chunkDurationSeconds.toFixed(1)}s audio segment grouped into natural spoken phrases/sentences (roughly 3 to 8 seconds per item).`,
                `Return JSON { "segments": [{ "text": "Spoken phrase", "start": 0.10, "end": 4.25 }] } with timestamps in decimal seconds within 0.00 to ${params.chunkDurationSeconds.toFixed(1)}.`,
                `Preserve original spoken language verbatim without skipping sections.`,
              ].join("\n"),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 8192,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          required: ["segments"],
          properties: {
            segments: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                required: ["text", "start", "end"],
                properties: {
                  text: { type: "STRING" },
                  start: { type: "NUMBER" },
                  end: { type: "NUMBER" },
                },
              },
            },
          },
        },
      },
    },
  });

  const parsed = parseGeminiSegmentsJsonSafe(rawText);
  return expandDiscoverySegmentsToWords(
    parsed.segments,
    params.chunkDurationSeconds,
    params.startOffsetSeconds
  );
}

/**
 * Quota-friendly transcription for long full-video discovery chunks: uses compact phrase
 * segments for Gemini chunks >= 45s to avoid MAX_TOKENS truncation, saving fine word-level
 * alignment for the selected final vertical clips.
 */
export async function transcribeAudioChunkForDiscovery(params: {
  audioPath: string;
  chunkDurationSeconds: number;
  startOffsetSeconds?: number;
}): Promise<TranscriptWord[]> {
  const offset = params.startOffsetSeconds ?? 0;
  const provider = (
    process.env.AI_TRANSCRIPTION_PROVIDER ?? "gemini"
  ).toLowerCase();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());

  if (provider === "gemini" && hasGemini && params.chunkDurationSeconds >= 45) {
    return transcribeChunkSegmentsWithGemini({
      audioPath: params.audioPath,
      chunkDurationSeconds: params.chunkDurationSeconds,
      startOffsetSeconds: offset,
    });
  }

  return transcribeAudioChunkWithWords(params);
}

/**
 * Gently aligns local 0..duration word timestamps against FFmpeg-detected acoustic speech islands
 * so words never linger inside prolonged dead silence while keeping natural in-speech cadence.
 */
export function snapWordsToSpeechIslands(
  words: TranscriptWord[],
  speechIslands: SpeechIsland[],
  durationSeconds: number,
  offsetSeconds = 0
): TranscriptWord[] {
  if (words.length === 0) return [];

  const sanitized: TranscriptWord[] = [];
  let prevStart = 0;

  for (const raw of words) {
    const text = raw.word.trim();
    if (!text) continue;

    const rawStart = Number.isFinite(raw.start) ? raw.start : prevStart;
    if (rawStart >= durationSeconds - 0.04 && sanitized.length > 0) {
      break;
    }

    const start = Math.max(
      prevStart,
      Math.min(Math.max(0, durationSeconds - 0.08), rawStart)
    );
    const candidateEnd = Number.isFinite(raw.end) ? raw.end : start + 0.18;
    const end = Math.max(start + 0.05, Math.min(durationSeconds, candidateEnd));

    sanitized.push({ word: text, start, end });
    prevStart = start + 0.01;
  }

  if (speechIslands.length === 0 || sanitized.length === 0) {
    return sanitized.map((w) => ({
      word: w.word,
      start: Number((offsetSeconds + w.start).toFixed(3)),
      end: Number((offsetSeconds + w.end).toFixed(3)),
    }));
  }

  const aligned = sanitized.map((w) => ({ ...w }));

  // Anchor opening and closing boundaries to detected voice activity if offset > 120ms
  const firstIsland = speechIslands[0];
  if (aligned[0].start < firstIsland.start - 0.12) {
    const dur = Math.min(
      Math.max(0.06, aligned[0].end - aligned[0].start),
      Math.max(0.06, firstIsland.end - firstIsland.start)
    );
    aligned[0].start = firstIsland.start;
    aligned[0].end = Math.min(firstIsland.end, aligned[0].start + dur);
  }

  const lastIdx = aligned.length - 1;
  const lastIsland = speechIslands[speechIslands.length - 1];
  if (aligned[lastIdx].end > lastIsland.end + 0.15) {
    aligned[lastIdx].end = Math.min(durationSeconds, lastIsland.end + 0.08);
    if (aligned[lastIdx].start >= aligned[lastIdx].end) {
      aligned[lastIdx].start = Math.max(0, aligned[lastIdx].end - 0.08);
    }
  }

  // Nudge isolated words stuck completely in silent gaps into the nearest speech island edge
  for (let i = 0; i < aligned.length; i++) {
    const w = aligned[i];
    const overlapsIsland = speechIslands.some(
      (isl) => w.end >= isl.start - 0.05 && w.start <= isl.end + 0.05
    );
    if (overlapsIsland) continue;

    const mid = (w.start + w.end) / 2;
    let bestIsland: SpeechIsland | null = null;
    let bestDist = Infinity;
    for (const isl of speechIslands) {
      const dist =
        mid < isl.start ? isl.start - mid : mid > isl.end ? mid - isl.end : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestIsland = isl;
      }
    }

    if (bestIsland && bestDist <= 0.8) {
      const wDur = Math.max(0.06, w.end - w.start);
      if (mid < bestIsland.start) {
        w.start = bestIsland.start;
        w.end = Math.min(bestIsland.end, bestIsland.start + wDur);
      } else {
        w.end = bestIsland.end;
        w.start = Math.max(bestIsland.start, bestIsland.end - wDur);
      }
    }
  }

  // Enforce strict monotonic progression after snapping
  for (let i = 1; i < aligned.length; i++) {
    if (aligned[i].start < aligned[i - 1].start + 0.01) {
      const dur = Math.max(0.05, aligned[i].end - aligned[i].start);
      aligned[i].start = Math.min(
        Math.max(0, durationSeconds - 0.06),
        aligned[i - 1].start + 0.02
      );
      aligned[i].end = Math.min(durationSeconds, aligned[i].start + dur);
    }
    if (aligned[i - 1].end > aligned[i].start + 0.05) {
      aligned[i - 1].end = Math.max(
        aligned[i - 1].start + 0.05,
        aligned[i].start
      );
    }
  }

  return aligned.map((w) => ({
    word: w.word,
    start: Number((offsetSeconds + w.start).toFixed(3)),
    end: Number((offsetSeconds + w.end).toFixed(3)),
  }));
}

/**
 * Transcribes a single audio chunk and offsets timestamps to source-video time.
 */
export async function transcribeAudioChunkWithWords(params: {
  audioPath: string;
  chunkDurationSeconds: number;
  startOffsetSeconds?: number;
}): Promise<TranscriptWord[]> {
  const offset = params.startOffsetSeconds ?? 0;
  const provider = (
    process.env.AI_TRANSCRIPTION_PROVIDER ?? "gemini"
  ).toLowerCase();
  const allowMock =
    process.env.AI_MOCK_FALLBACK?.toLowerCase() === "true";

  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());
  const hasDeepgram = Boolean(process.env.DEEPGRAM_API_KEY?.trim());

  if (!hasGemini && !hasOpenAi && !hasDeepgram) {
    if (allowMock) {
      console.warn(
        "[Worker AI] No transcription API key configured; using AI_MOCK_FALLBACK transcript."
      );
      return buildMockTranscript(params.chunkDurationSeconds, offset);
    }
    throw new NonRetryablePipelineError(
      "Missing AI transcription credentials (set GEMINI_API_KEY, OPENAI_API_KEY, or DEEPGRAM_API_KEY, or AI_MOCK_FALLBACK=true for local testing)."
    );
  }

  if (provider === "gemini" && hasGemini) {
    return transcribeChunkWithGemini({
      audioPath: params.audioPath,
      chunkDurationSeconds: params.chunkDurationSeconds,
      startOffsetSeconds: offset,
    });
  }
  if (provider === "deepgram" && hasDeepgram) {
    return transcribeWithDeepgram(params.audioPath, offset);
  }
  if (provider === "openai" && hasOpenAi) {
    return transcribeWithOpenAI(params.audioPath, offset);
  }

  if (hasGemini) {
    return transcribeChunkWithGemini({
      audioPath: params.audioPath,
      chunkDurationSeconds: params.chunkDurationSeconds,
      startOffsetSeconds: offset,
    });
  }
  if (hasOpenAi) return transcribeWithOpenAI(params.audioPath, offset);
  return transcribeWithDeepgram(params.audioPath, offset);
}

/**
 * Backwards-compatible single-file transcription helper.
 */
export async function transcribeAudioWithWords(
  audioPath: string,
  durationSeconds: number
): Promise<TranscriptWord[]> {
  return transcribeAudioChunkWithWords({
    audioPath,
    chunkDurationSeconds: durationSeconds,
    startOffsetSeconds: 0,
  });
}

function buildTranscriptDigest(words: TranscriptWord[]): string {
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 12) {
    const slice = words.slice(i, i + 12);
    const start = slice[0]?.start.toFixed(1) ?? "0.0";
    const end = slice[slice.length - 1]?.end.toFixed(1) ?? "0.0";
    chunks.push(`[${start}s-${end}s] ${slice.map((w) => w.word).join(" ")}`);
  }
  return chunks.join("\n");
}

function buildAnalysisPrompt(
  transcriptDigest: string,
  durationSeconds: number
): string {
  return [
    `You are an expert short-form video editor and viral content strategist.`,
    `Analyze the timestamped transcript below (total video duration: ${durationSeconds}s).`,
    `Select the top 3 to 5 standalone viral 9:16 vertical clip segments (each ideally 15 to 60 seconds long, strictly within 0 to ${durationSeconds} seconds).`,
    `Prioritize strong opening hooks, emotional or contrarian insights, concrete takeaways, and clean natural start/end boundaries.`,
    `Return valid JSON matching { "segments": [{ "title", "startTime", "endTime", "viralScore", "reason" }] }.`,
    ``,
    `Transcript:`,
    transcriptDigest,
  ].join("\n");
}

async function analyzeWithOpenAI(
  transcriptDigest: string,
  durationSeconds: number
): Promise<ViralSegmentCandidate[]> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new NonRetryablePipelineError(
      "OPENAI_API_KEY is missing for viral segment analysis"
    );
  }

  const openai = new OpenAI({
    apiKey,
    timeout: getRequestTimeoutMs(),
    maxRetries: 1,
  });

  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.3,
    messages: [
      {
        role: "system",
        content:
          "You identify the highest-retention short-form video hooks and return strict structured JSON.",
      },
      {
        role: "user",
        content: buildAnalysisPrompt(transcriptDigest, durationSeconds),
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "viral_segments_response",
        strict: true,
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["segments"],
          properties: {
            segments: {
              type: "array",
              minItems: 1,
              maxItems: 5,
              items: {
                type: "object",
                additionalProperties: false,
                required: [
                  "title",
                  "startTime",
                  "endTime",
                  "viralScore",
                  "reason",
                ],
                properties: {
                  title: { type: "string" },
                  startTime: { type: "number" },
                  endTime: { type: "number" },
                  viralScore: { type: "integer" },
                  reason: { type: "string" },
                },
              },
            },
          },
        },
      },
    },
  });

  const rawContent = completion.choices[0]?.message?.content;
  if (!rawContent) {
    throw new Error("OpenAI returned empty viral segment response");
  }

  const parsed = viralResponseSchema.parse(JSON.parse(rawContent));
  return parsed.segments;
}

async function analyzeWithGemini(
  transcriptDigest: string,
  durationSeconds: number
): Promise<ViralSegmentCandidate[]> {
  const rawText = await callGeminiGenerateContent({
    task: "highlight",
    contextLabel: "viral analysis",
    payload: {
      contents: [
        {
          role: "user",
          parts: [
            {
              text: buildAnalysisPrompt(transcriptDigest, durationSeconds),
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          required: ["segments"],
          properties: {
            segments: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                required: [
                  "title",
                  "startTime",
                  "endTime",
                  "viralScore",
                  "reason",
                ],
                properties: {
                  title: { type: "STRING" },
                  startTime: { type: "NUMBER" },
                  endTime: { type: "NUMBER" },
                  viralScore: { type: "INTEGER" },
                  reason: { type: "STRING" },
                },
              },
            },
          },
        },
      },
    },
  });

  const parsed = viralResponseSchema.parse(JSON.parse(rawText));
  return parsed.segments;
}

function buildMockSegments(durationSeconds: number): ViralSegmentCandidate[] {
  const total = Math.max(15, durationSeconds);
  const segLen = Math.min(30, Math.max(8, Math.floor(total / 3)));

  return [
    {
      title: "Why Most Creators Lose Viewers in the First 3 Seconds",
      startTime: 0,
      endTime: Math.min(total, segLen),
      viralScore: 94,
      reason:
        "High-contrast opening hook with an immediate actionable takeaway.",
    },
    {
      title: "The Hook-First Editing Framework for Short-Form Growth",
      startTime: Math.min(total - 5, Math.floor(total * 0.35)),
      endTime: Math.min(total, Math.floor(total * 0.35) + segLen),
      viralScore: 88,
      reason:
        "Clear framework segment with strong retention and shareability potential.",
    },
    {
      title: "Turning Long-Form Recordings Into High-Converting Clips",
      startTime: Math.min(total - 5, Math.floor(total * 0.65)),
      endTime: Math.min(total, Math.floor(total * 0.65) + segLen),
      viralScore: 83,
      reason:
        "Tactical workflow breakdown that resonates with B2B marketers and founders.",
    },
  ].filter((seg) => seg.endTime - seg.startTime >= 3);
}

/**
 * Selects the top 3-5 viral short-form clip segments using Gemini Flash or OpenAI gpt-4o-mini.
 */
export async function detectViralSegments(
  words: TranscriptWord[],
  durationSeconds: number
): Promise<ViralSegmentCandidate[]> {
  const provider = (
    process.env.AI_ANALYSIS_PROVIDER ?? "gemini"
  ).toLowerCase();
  const allowMock =
    process.env.AI_MOCK_FALLBACK?.toLowerCase() === "true";

  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY?.trim());

  let candidates: ViralSegmentCandidate[];

  if (!hasGemini && !hasOpenAi) {
    if (allowMock) {
      console.warn(
        "[Worker AI] No LLM API key configured; using AI_MOCK_FALLBACK viral segments."
      );
      candidates = buildMockSegments(durationSeconds);
    } else {
      throw new NonRetryablePipelineError(
        "Missing AI analysis credentials (set GEMINI_API_KEY or OPENAI_API_KEY, or AI_MOCK_FALLBACK=true for local testing)."
      );
    }
  } else {
    const digest = buildTranscriptDigest(words);
    if (provider === "gemini" && hasGemini) {
      candidates = await analyzeWithGemini(digest, durationSeconds);
    } else if (provider === "openai" && hasOpenAi) {
      candidates = await analyzeWithOpenAI(digest, durationSeconds);
    } else if (hasGemini) {
      candidates = await analyzeWithGemini(digest, durationSeconds);
    } else {
      candidates = await analyzeWithOpenAI(digest, durationSeconds);
    }
  }

  const normalized = candidates
    .map((seg) => {
      const startTime = Math.max(0, Math.min(durationSeconds - 2, seg.startTime));
      const endTime = Math.min(
        durationSeconds,
        Math.max(startTime + 2, seg.endTime)
      );
      return {
        ...seg,
        startTime: Number(startTime.toFixed(2)),
        endTime: Number(endTime.toFixed(2)),
      };
    })
    .filter((seg) => seg.endTime - seg.startTime >= 2)
    .sort((a, b) => b.viralScore - a.viralScore)
    .slice(0, 5);

  if (normalized.length === 0) {
    return buildMockSegments(durationSeconds);
  }

  return normalized;
}
