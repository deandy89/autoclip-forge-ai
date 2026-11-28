import "./load-env";
import { UnrecoverableError, Worker, type Job } from "bullmq";
import { eq } from "drizzle-orm";
import IORedis from "ioredis";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  clips,
  db,
  pool,
  projects,
  type CaptionStyle,
  type ProjectPipelineCheckpoint,
  type TranscriptChunkCheckpoint,
  type TranscriptWord,
} from "../src/db";
import {
  CLIPFORGE_QUEUE_NAME,
  normalizeRedisUrl,
  shouldUseRedisTls,
  type ProcessVideoJobPayload,
  type RenderClipJobPayload,
} from "../src/lib/queue";
import {
  detectViralSegments,
  getGeminiRoutingSummary,
  NonRetryablePipelineError,
  snapWordsToSpeechIslands,
  transcribeAudioChunkForDiscovery,
  transcribeAudioChunkWithWords,
} from "./ai-pipeline";
import { generateAssSubtitles } from "./ass-generator";
import { downloadSourceVideo, uploadRenderedClip } from "./storage";
import {
  analyzeAudioSpeechIslands,
  burnAssSubtitlesOnClip,
  extractAudioForTranscription,
  probeVideoMetadata,
  renderVerticalClip,
  splitAudioAtSilenceBoundaries,
  splitAudioIntoChunks,
  trimAndCropVerticalClip,
} from "./video-engine";

const DEFAULT_CAPTION_STYLES: CaptionStyle[] = [
  "hormozi_green",
  "clean_white",
  "minimal_box",
];

function getAudioChunkSeconds(): number {
  const raw = process.env.AUDIO_CHUNK_SECONDS?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (Number.isFinite(parsed) && parsed >= 20 && parsed <= 300) {
    return parsed;
  }
  return 120; // 2-minute phrase chunks for low-quota full-video discovery
}

async function createTempDir(prefix: string): Promise<string> {
  return fs.promises.mkdtemp(path.join(os.tmpdir(), `clipforge-${prefix}-`));
}

async function cleanupTempDir(dirPath: string): Promise<void> {
  try {
    await fs.promises.rm(dirPath, { recursive: true, force: true });
  } catch (err) {
    console.warn(`[Worker Cleanup] Failed to remove ${dirPath}:`, err);
  }
}

async function saveProjectCheckpoint(
  projectId: string,
  checkpoint: ProjectPipelineCheckpoint
): Promise<void> {
  await db
    .update(projects)
    .set({ pipelineCheckpoint: checkpoint })
    .where(eq(projects.id, projectId));
}

async function transcribeWithCheckpoints(params: {
  projectId: string;
  audioPath: string;
  chunksDir: string;
  initialCheckpoint: ProjectPipelineCheckpoint;
  job: Job<ProcessVideoJobPayload>;
}): Promise<{ words: TranscriptWord[]; checkpoint: ProjectPipelineCheckpoint }> {
  const { projectId, audioPath, chunksDir, job } = params;
  const checkpoint: ProjectPipelineCheckpoint = {
    ...params.initialCheckpoint,
    completedChunks: [...(params.initialCheckpoint.completedChunks ?? [])],
  };

  if (
    checkpoint.transcriptWords &&
    checkpoint.transcriptWords.length > 0
  ) {
    console.log(
      `[Worker process-video] Project ${projectId}: reusing persisted transcript (${checkpoint.transcriptWords.length} words).`
    );
    return { words: checkpoint.transcriptWords, checkpoint };
  }

  const chunkDurationSeconds = getAudioChunkSeconds();
  const audioChunks = await splitAudioIntoChunks({
    audioPath,
    chunksDir,
    chunkDurationSeconds,
  });

  checkpoint.totalChunks = audioChunks.length;
  await saveProjectCheckpoint(projectId, {
    ...checkpoint,
    updatedAt: new Date().toISOString(),
  });

  const completedByIndex = new Map<number, TranscriptChunkCheckpoint>();
  for (const saved of checkpoint.completedChunks ?? []) {
    completedByIndex.set(saved.chunkIndex, saved);
  }

  for (const chunk of audioChunks) {
    if (completedByIndex.has(chunk.chunkIndex)) {
      console.log(
        `[Worker process-video] Project ${projectId}: skipping already-checkpointed chunk ${chunk.chunkIndex + 1}/${audioChunks.length}.`
      );
      continue;
    }

    const chunkWords = await transcribeAudioChunkForDiscovery({
      audioPath: chunk.filePath,
      chunkDurationSeconds: chunk.durationSeconds,
      startOffsetSeconds: chunk.startOffsetSeconds,
    });

    const chunkCheckpoint: TranscriptChunkCheckpoint = {
      chunkIndex: chunk.chunkIndex,
      startOffsetSeconds: chunk.startOffsetSeconds,
      durationSeconds: chunk.durationSeconds,
      words: chunkWords,
    };

    completedByIndex.set(chunk.chunkIndex, chunkCheckpoint);
    checkpoint.completedChunks = Array.from(completedByIndex.values()).sort(
      (a, b) => a.chunkIndex - b.chunkIndex
    );
    checkpoint.updatedAt = new Date().toISOString();

    const progressPercent = Math.round(
      20 + (checkpoint.completedChunks.length / audioChunks.length) * 25
    );

    await db
      .update(projects)
      .set({
        pipelineCheckpoint: checkpoint,
        progress: progressPercent,
      })
      .where(eq(projects.id, projectId));
    await job.updateProgress(progressPercent);
  }

  const mergedWords = Array.from(completedByIndex.values())
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .flatMap((c) => c.words);

  checkpoint.transcriptWords = mergedWords;
  checkpoint.updatedAt = new Date().toISOString();
  await saveProjectCheckpoint(projectId, checkpoint);

  return { words: mergedWords, checkpoint };
}

/**
 * Re-transcribes & acoustically aligns a trimmed clip's exact audio using <=22s silence-bounded
 * sub-slices and PCM speech islands so burned-in subtitles match speech with sub-150ms precision.
 */
async function alignClipTranscriptWithAudio(params: {
  trimmedVideoPath: string;
  workDir: string;
  clipId: string;
  clipStartTime: number;
  clipEndTime: number;
  fallbackWords: TranscriptWord[];
}): Promise<TranscriptWord[]> {
  const {
    trimmedVideoPath,
    workDir,
    clipId,
    clipStartTime,
    clipEndTime,
    fallbackWords,
  } = params;
  const clipAudioPath = path.join(workDir, `clip-align-${clipId}.mp3`);
  const slicesDir = path.join(workDir, `clip-slices-${clipId}`);

  try {
    await extractAudioForTranscription(trimmedVideoPath, clipAudioPath);
    const { durationSeconds, speechIslands } =
      await analyzeAudioSpeechIslands(clipAudioPath);

    if (speechIslands.length === 0) {
      console.log(
        `[Worker align-clip] Clip ${clipId}: no active speech detected; keeping discovery words.`
      );
      return fallbackWords;
    }

    const slices = await splitAudioAtSilenceBoundaries({
      audioPath: clipAudioPath,
      outputDir: slicesDir,
      durationSeconds,
      speechIslands,
      maxSliceSeconds: 22,
    });

    const localWords: TranscriptWord[] = [];
    for (const slice of slices) {
      const sliceWords = await transcribeAudioChunkWithWords({
        audioPath: slice.filePath,
        chunkDurationSeconds: slice.durationSeconds,
        startOffsetSeconds: slice.startOffsetSeconds,
      });
      localWords.push(...sliceWords);
    }

    if (localWords.length === 0) {
      return fallbackWords;
    }

    const alignedWords = snapWordsToSpeechIslands(
      localWords,
      speechIslands,
      durationSeconds,
      clipStartTime
    ).map((w) => {
      const clampedStart = Math.max(clipStartTime, Math.min(clipEndTime, w.start));
      const clampedEnd = Math.max(
        clampedStart + 0.05,
        Math.min(clipEndTime, w.end)
      );
      return {
        word: w.word,
        start: Number(clampedStart.toFixed(3)),
        end: Number(clampedEnd.toFixed(3)),
      };
    });

    console.log(
      `[Worker align-clip] Clip ${clipId}: aligned ${alignedWords.length} words across ${slices.length} acoustic slice(s) (${durationSeconds.toFixed(2)}s).`
    );
    return alignedWords;
  } catch (error) {
    console.warn(
      `[Worker align-clip] Clip ${clipId}: alignment failed, falling back to discovery words:`,
      error instanceof Error ? error.message : error
    );
    return fallbackWords;
  } finally {
    await fs.promises.rm(clipAudioPath, { force: true }).catch(() => undefined);
    await fs.promises
      .rm(slicesDir, { recursive: true, force: true })
      .catch(() => undefined);
  }
}

async function handleProcessVideoJob(
  job: Job<ProcessVideoJobPayload>
): Promise<void> {
  const { projectId, userId, sourceVideoKey, sourceUrl } = job.data;
  const workDir = await createTempDir(projectId);

  try {
    const existingProject = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
      with: { clips: true },
    });

    if (!existingProject) {
      throw new NonRetryablePipelineError(`Project ${projectId} not found`);
    }

    let checkpoint: ProjectPipelineCheckpoint = {
      ...(existingProject.pipelineCheckpoint ?? {}),
      updatedAt: new Date().toISOString(),
    };

    await db
      .update(projects)
      .set({ status: "transcribing", progress: 10, errorMessage: null })
      .where(eq(projects.id, projectId));

    const sourcePath = path.join(workDir, "source.mp4");
    const audioPath = path.join(workDir, "audio.mp3");
    const chunksDir = path.join(workDir, "chunks");

    await downloadSourceVideo({
      sourceVideoKey,
      sourceUrl,
      destinationPath: sourcePath,
    });

    const metadata = await probeVideoMetadata(sourcePath);

    if (!metadata.hasAudio) {
      throw new NonRetryablePipelineError(
        "Source video does not contain an audio stream to transcribe."
      );
    }

    checkpoint.durationSeconds = metadata.durationSeconds;
    checkpoint.hasAudio = metadata.hasAudio;
    checkpoint.updatedAt = new Date().toISOString();

    await db
      .update(projects)
      .set({
        durationSeconds: metadata.durationSeconds,
        progress: 20,
        pipelineCheckpoint: checkpoint,
      })
      .where(eq(projects.id, projectId));

    let words: TranscriptWord[];
    if (checkpoint.transcriptWords && checkpoint.transcriptWords.length > 0) {
      words = checkpoint.transcriptWords;
      console.log(
        `[Worker process-video] Project ${projectId}: loaded persisted transcript (${words.length} words), skipping audio extraction.`
      );
    } else {
      await extractAudioForTranscription(sourcePath, audioPath);
      const transcribed = await transcribeWithCheckpoints({
        projectId,
        audioPath,
        chunksDir,
        initialCheckpoint: checkpoint,
        job,
      });
      words = transcribed.words;
      checkpoint = transcribed.checkpoint;
    }

    await db
      .update(projects)
      .set({ status: "analyzing", progress: 45 })
      .where(eq(projects.id, projectId));

    let activeClips = existingProject.clips;

    if (activeClips.length === 0) {
      let viralSegments = checkpoint.viralSegments;

      if (!viralSegments || viralSegments.length === 0) {
        viralSegments = await detectViralSegments(
          words,
          metadata.durationSeconds
        );
        checkpoint.viralSegments = viralSegments;
        checkpoint.updatedAt = new Date().toISOString();
        await saveProjectCheckpoint(projectId, checkpoint);
      } else {
        console.log(
          `[Worker process-video] Project ${projectId}: reusing ${viralSegments.length} persisted viral segments.`
        );
      }

      activeClips = await db
        .insert(clips)
        .values(
          viralSegments.map((seg, index) => ({
            projectId,
            title: seg.title,
            viralScore: seg.viralScore,
            viralReason: seg.reason,
            startTime: seg.startTime,
            endTime: seg.endTime,
            transcriptWords: words.filter(
              (w) => w.end >= seg.startTime && w.start <= seg.endTime
            ),
            captionStyle:
              DEFAULT_CAPTION_STYLES[index % DEFAULT_CAPTION_STYLES.length],
            status: "pending" as const,
          }))
        )
        .returning();
    } else {
      console.log(
        `[Worker process-video] Project ${projectId}: reusing ${activeClips.length} persisted clip rows.`
      );
    }

    await db
      .update(projects)
      .set({ status: "rendering", progress: 55 })
      .where(eq(projects.id, projectId));

    const totalClips = activeClips.length;
    for (let i = 0; i < totalClips; i++) {
      const clip = activeClips[i];

      if (clip.status === "ready" && clip.renderedVideoKey) {
        const progressPercent = Math.round(55 + ((i + 1) / totalClips) * 40);
        await db
          .update(projects)
          .set({ progress: progressPercent })
          .where(eq(projects.id, projectId));
        continue;
      }

      await db
        .update(clips)
        .set({ status: "rendering" })
        .where(eq(clips.id, clip.id));

      const trimmedClipPath = path.join(workDir, `clip-${clip.id}-nosub.mp4`);
      const assPath = path.join(workDir, `clip-${clip.id}.ass`);
      const outputPath = path.join(workDir, `clip-${clip.id}.mp4`);

      let alignedWords = clip.transcriptWords;

      try {
        await trimAndCropVerticalClip({
          inputPath: sourcePath,
          outputPath: trimmedClipPath,
          startTime: clip.startTime,
          endTime: clip.endTime,
          hasAudio: metadata.hasAudio,
          fastIntermediate: true,
        });

        if (metadata.hasAudio) {
          alignedWords = await alignClipTranscriptWithAudio({
            trimmedVideoPath: trimmedClipPath,
            workDir,
            clipId: clip.id,
            clipStartTime: clip.startTime,
            clipEndTime: clip.endTime,
            fallbackWords: clip.transcriptWords,
          });

          await db
            .update(clips)
            .set({ transcriptWords: alignedWords })
            .where(eq(clips.id, clip.id));
        }

        const assContent = generateAssSubtitles({
          transcriptWords: alignedWords,
          clipStartTime: clip.startTime,
          clipEndTime: clip.endTime,
          captionStyle: clip.captionStyle,
          title: clip.title,
        });

        await fs.promises.writeFile(assPath, assContent, "utf8");

        await burnAssSubtitlesOnClip({
          inputPath: trimmedClipPath,
          assPath,
          outputPath,
          hasAudio: metadata.hasAudio,
        });

        const renderedVideoKey = await uploadRenderedClip({
          localPath: outputPath,
          userId,
          projectId,
          clipId: clip.id,
        });

        await db
          .update(clips)
          .set({
            renderedVideoKey,
            transcriptWords: alignedWords,
            status: "ready",
          })
          .where(eq(clips.id, clip.id));
      } finally {
        await fs.promises
          .rm(trimmedClipPath, { force: true })
          .catch(() => undefined);
      }

      const progressPercent = Math.round(55 + ((i + 1) / totalClips) * 40);
      await db
        .update(projects)
        .set({ progress: progressPercent })
        .where(eq(projects.id, projectId));
      await job.updateProgress(progressPercent);
    }

    await db
      .update(projects)
      .set({ status: "completed", progress: 100 })
      .where(eq(projects.id, projectId));
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown worker processing error";
    console.error(`[Worker process-video] Project ${projectId} failed:`, error);

    await db
      .update(projects)
      .set({
        status: "failed",
        errorMessage: message.slice(0, 1000),
      })
      .where(eq(projects.id, projectId));

    if (
      error instanceof NonRetryablePipelineError ||
      message.includes("spawn yt-dlp ENOENT")
    ) {
      throw new UnrecoverableError(message);
    }

    throw error;
  } finally {
    await cleanupTempDir(workDir);
  }
}

async function handleRenderClipJob(
  job: Job<RenderClipJobPayload>
): Promise<void> {
  const {
    clipId,
    projectId,
    userId,
    startTime,
    endTime,
    captionStyle,
    transcriptWords,
  } = job.data;
  const workDir = await createTempDir(`clip-${clipId}`);

  try {
    const project = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    if (!project) {
      throw new UnrecoverableError(`Parent project ${projectId} not found`);
    }

    const sourcePath = path.join(workDir, "source.mp4");
    const assPath = path.join(workDir, `render-${clipId}.ass`);
    const outputPath = path.join(workDir, `render-${clipId}.mp4`);

    await downloadSourceVideo({
      sourceVideoKey: project.sourceVideoKey,
      sourceUrl: project.sourceUrl ?? undefined,
      destinationPath: sourcePath,
    });

    const metadata = await probeVideoMetadata(sourcePath);

    const assContent = generateAssSubtitles({
      transcriptWords,
      clipStartTime: startTime,
      clipEndTime: endTime,
      captionStyle,
      title: `Clip ${clipId}`,
    });
    await fs.promises.writeFile(assPath, assContent, "utf8");

    await renderVerticalClip({
      inputPath: sourcePath,
      assPath,
      outputPath,
      startTime,
      endTime,
      hasAudio: metadata.hasAudio,
      onProgress: (pct) => {
        void job.updateProgress(pct);
      },
    });

    const renderedVideoKey = await uploadRenderedClip({
      localPath: outputPath,
      userId,
      projectId,
      clipId,
    });

    await db
      .update(clips)
      .set({
        renderedVideoKey,
        status: "ready",
      })
      .where(eq(clips.id, clipId));
  } catch (error) {
    console.error(`[Worker render-clip] Clip ${clipId} failed:`, error);
    await db
      .update(clips)
      .set({ status: "pending" })
      .where(eq(clips.id, clipId));
    throw error;
  } finally {
    await cleanupTempDir(workDir);
  }
}

function startWorker() {
  const redisUrl = normalizeRedisUrl(process.env.REDIS_URL);
  const connection = new IORedis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    ...(shouldUseRedisTls(redisUrl)
      ? { tls: { rejectUnauthorized: false } }
      : {}),
  });

  // Default to concurrency=1 for smooth, quota-predictable sequential video execution
  const concurrency = Math.max(
    1,
    Number.parseInt(process.env.WORKER_CONCURRENCY ?? "1", 10) || 1
  );

  const worker = new Worker(
    CLIPFORGE_QUEUE_NAME,
    async (job) => {
      if (job.name === "process-video") {
        await handleProcessVideoJob(job as Job<ProcessVideoJobPayload>);
        return;
      }

      if (job.name === "render-clip") {
        await handleRenderClipJob(job as Job<RenderClipJobPayload>);
        return;
      }

      throw new UnrecoverableError(`Unsupported BullMQ job name: ${job.name}`);
    },
    {
      connection,
      concurrency,
    }
  );

  worker.on("ready", () => {
    const routing = getGeminiRoutingSummary();
    console.log(
      `[ClipForge Worker] Listening on queue "${CLIPFORGE_QUEUE_NAME}" (concurrency=${concurrency}, chunkSeconds=${getAudioChunkSeconds()}, timeoutMs=${routing.timeoutMs})`
    );
    if (routing.transcribeModels.length > 0) {
      console.log(
        `[ClipForge Worker] Gemini routing: transcribe=[${routing.transcribeModels.join(" -> ")}], highlight=[${routing.highlightModels.join(" -> ")}]`
      );
    }
  });

  worker.on("completed", (job) => {
    console.log(`[ClipForge Worker] Completed job ${job.name} (${job.id})`);
  });

  worker.on("failed", (job, err) => {
    console.error(
      `[ClipForge Worker] Failed job ${job?.name ?? "unknown"} (${job?.id ?? "n/a"}):`,
      err.message
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[ClipForge Worker] Received ${signal}, shutting down...`);
    await worker.close();
    await connection.quit();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startWorker();
