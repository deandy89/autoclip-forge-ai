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

function getRedisConnection(): IORedis {
  if (!globalForQueue.redisConnection) {
    const redisUrl =
      process.env.REDIS_URL?.trim() || "redis://localhost:6379";
    const useTls = redisUrl.startsWith("rediss://");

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
  const redisUrl = process.env.REDIS_URL?.trim();
  const pointsToLocalhost =
    Boolean(redisUrl) &&
    /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(redisUrl!);

  if (process.env.VERCEL && (!redisUrl || pointsToLocalhost)) {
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
