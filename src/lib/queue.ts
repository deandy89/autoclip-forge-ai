import { Queue } from "bullmq";
import IORedis from "ioredis";
import type { CaptionStyle, TranscriptWord } from "@/db/schema";

export const CLIPFORGE_QUEUE_NAME = "clipforge-video-jobs";

export interface ProcessVideoJobPayload {
  projectId: string;
  userId: string;
  sourceVideoKey: string;
  sourceUrl?: string;
  title: string;
  durationSeconds: number;
}

export interface RenderClipJobPayload {
  clipId: string;
  projectId: string;
  userId: string;
  startTime: number;
  endTime: number;
  captionStyle: CaptionStyle;
  transcriptWords: TranscriptWord[];
}

export type ClipForgeJobName = "process-video" | "render-clip";

const globalForQueue = globalThis as unknown as {
  redisConnection: IORedis | undefined;
  videoQueue: Queue | undefined;
};

/**
 * Normalizes REDIS_URL inputs (including pasted `redis-cli --tls -u redis://...` snippets)
 * and upgrades Upstash/TLS endpoints to `rediss://`.
 */
export function normalizeRedisUrl(raw?: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "redis://localhost:6379";

  const hasTlsFlag = /--tls\b/i.test(trimmed);
  const matches = trimmed.match(/rediss?:\/\/[^\s"']+/gi);
  let extracted =
    matches && matches.length > 0 ? matches[matches.length - 1] : trimmed;

  if (
    extracted.startsWith("redis://") &&
    (hasTlsFlag || /\.upstash\.io\b/i.test(extracted))
  ) {
    extracted = `rediss://${extracted.slice("redis://".length)}`;
  }

  return extracted;
}

export function shouldUseRedisTls(redisUrl: string): boolean {
  return redisUrl.startsWith("rediss://");
}

function getRedisConnection(): IORedis {
  if (!globalForQueue.redisConnection) {
    const redisUrl = normalizeRedisUrl(process.env.REDIS_URL);
    const useTls = shouldUseRedisTls(redisUrl);

    globalForQueue.redisConnection = new IORedis(redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: false,
      lazyConnect: true,
      connectTimeout: 5000,
      commandTimeout: 5000,
      retryStrategy: (times) => (times <= 2 ? times * 200 : null),
      ...(useTls ? { tls: { rejectUnauthorized: false } } : {}),
    });
  }
  return globalForQueue.redisConnection;
}

function assertQueueConfigured(): void {
  const raw = process.env.REDIS_URL?.trim();
  const normalized = normalizeRedisUrl(raw);
  const pointsToLocalhost =
    /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(normalized);

  if (process.env.VERCEL && (!raw || pointsToLocalhost)) {
    throw new Error(
      "REDIS_URL is missing or points to localhost in Vercel Environment Variables. Configure a cloud Redis (e.g. Upstash rediss://...) and run the external FFmpeg worker."
    );
  }
}

/**
 * Returns the singleton BullMQ Queue producer for ClipForge video jobs.
 */
export function getVideoQueue(): Queue {
  if (!globalForQueue.videoQueue) {
    globalForQueue.videoQueue = new Queue(CLIPFORGE_QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 2,
        backoff: {
          type: "exponential",
          delay: 10000,
        },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
  }

  return globalForQueue.videoQueue;
}

/**
 * Enqueues a full long-form video transcription, viral hook analysis, and clip rendering job.
 */
export async function enqueueProcessVideoJob(
  payload: ProcessVideoJobPayload
): Promise<string> {
  assertQueueConfigured();
  const queue = getVideoQueue();
  const job = await queue.add("process-video", payload, {
    jobId: `process-${payload.projectId}`,
  });
  return job.id ?? `process-${payload.projectId}`;
}

/**
 * Enqueues a single-clip re-render job after user trim, caption, or style edits.
 */
export async function enqueueRenderClipJob(
  payload: RenderClipJobPayload
): Promise<string> {
  assertQueueConfigured();
  const queue = getVideoQueue();
  const job = await queue.add("render-clip", payload, {
    jobId: `render-${payload.clipId}-${Date.now()}`,
  });
  return job.id ?? `render-${payload.clipId}`;
}
