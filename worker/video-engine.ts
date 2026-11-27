import ffmpeg from "fluent-ffmpeg";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

if (process.env.FFMPEG_PATH) {
  ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
}
if (process.env.FFPROBE_PATH) {
  ffmpeg.setFfprobePath(process.env.FFPROBE_PATH);
}

export interface VideoMetadata {
  durationSeconds: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface AudioChunkInfo {
  chunkIndex: number;
  filePath: string;
  startOffsetSeconds: number;
  durationSeconds: number;
}

export interface SpeechIsland {
  start: number;
  end: number;
}

export interface AudioSlicePlan {
  sliceIndex: number;
  filePath: string;
  startOffsetSeconds: number;
  durationSeconds: number;
}

/**
 * Escapes file paths for FFmpeg libass filter arguments across Linux and Windows.
 */
function escapeFfmpegFilterPath(filePath: string): string {
  return path
    .resolve(filePath)
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

/**
 * Probes exact media duration in fractional seconds via ffprobe.
 */
export function probeMediaDurationSeconds(inputPath: string): Promise<number> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) {
        reject(new Error(`ffprobe duration failed: ${err.message}`));
        return;
      }
      const duration = Number(metadata.format.duration ?? 0);
      resolve(Number.isFinite(duration) && duration > 0 ? duration : 1);
    });
  });
}

/**
 * Probes source video dimensions, duration, and audio availability using ffprobe.
 */
export function probeVideoMetadata(inputPath: string): Promise<VideoMetadata> {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(inputPath, (err, metadata) => {
      if (err) {
        reject(new Error(`ffprobe failed: ${err.message}`));
        return;
      }

      const videoStream = metadata.streams.find(
        (stream) => stream.codec_type === "video"
      );
      const audioStream = metadata.streams.find(
        (stream) => stream.codec_type === "audio"
      );

      const durationSeconds = Math.max(
        1,
        Math.round(Number(metadata.format.duration ?? 0))
      );

      resolve({
        durationSeconds,
        width: videoStream?.width ?? 1920,
        height: videoStream?.height ?? 1080,
        hasAudio: Boolean(audioStream),
      });
    });
  });
}

/**
 * Extracts lightweight compressed mono 16kHz speech MP3 (~24kbps) for quota-friendly AI transcription.
 */
export function extractAudioForTranscription(
  inputPath: string,
  outputAudioPath: string
): Promise<void> {
  const speechBitrate = process.env.SPEECH_AUDIO_BITRATE?.trim() || "24k";

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioBitrate(speechBitrate)
      .format("mp3")
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Audio extraction failed: ${err.message}`))
      )
      .save(outputAudioPath);
  });
}

/**
 * Splits a compressed speech audio file into manageable segments (default 180s = 3 minutes)
 * so AI transcription stays fast, avoids token truncation, and checkpoints per chunk.
 */
export async function splitAudioIntoChunks(params: {
  audioPath: string;
  chunksDir: string;
  chunkDurationSeconds?: number;
}): Promise<AudioChunkInfo[]> {
  const chunkDuration = Math.max(
    20,
    Math.min(300, params.chunkDurationSeconds ?? 120)
  );
  const totalDuration = await probeMediaDurationSeconds(params.audioPath);

  if (totalDuration <= chunkDuration + 15) {
    return [
      {
        chunkIndex: 0,
        filePath: params.audioPath,
        startOffsetSeconds: 0,
        durationSeconds: Number(totalDuration.toFixed(3)),
      },
    ];
  }

  await fs.promises.mkdir(params.chunksDir, { recursive: true });
  const outputPattern = path.join(params.chunksDir, "chunk-%03d.mp3");

  await new Promise<void>((resolve, reject) => {
    ffmpeg(params.audioPath)
      .outputOptions([
        "-f",
        "segment",
        "-segment_time",
        String(chunkDuration),
        "-reset_timestamps",
        "1",
        "-c",
        "copy",
      ])
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Audio chunking failed: ${err.message}`))
      )
      .save(outputPattern);
  });

  const chunkFiles = (await fs.promises.readdir(params.chunksDir))
    .filter((name) => name.startsWith("chunk-") && name.endsWith(".mp3"))
    .sort();

  if (chunkFiles.length === 0) {
    return [
      {
        chunkIndex: 0,
        filePath: params.audioPath,
        startOffsetSeconds: 0,
        durationSeconds: Number(totalDuration.toFixed(3)),
      },
    ];
  }

  const chunks: AudioChunkInfo[] = [];
  let runningOffset = 0;

  for (let idx = 0; idx < chunkFiles.length; idx++) {
    const filePath = path.join(params.chunksDir, chunkFiles[idx]);
    const dur = await probeMediaDurationSeconds(filePath);
    chunks.push({
      chunkIndex: idx,
      filePath,
      startOffsetSeconds: Number(runningOffset.toFixed(3)),
      durationSeconds: Number(dur.toFixed(3)),
    });
    runningOffset += dur;
  }

  return chunks;
}

function extractRawPcmMono8k(inputPath: string): Promise<Buffer> {
  const ffmpegBinary = process.env.FFMPEG_PATH?.trim() || "ffmpeg";

  return new Promise((resolve, reject) => {
    const proc = spawn(
      ffmpegBinary,
      [
        "-v",
        "error",
        "-i",
        inputPath,
        "-f",
        "s16le",
        "-ac",
        "1",
        "-ar",
        "8000",
        "pipe:1",
      ],
      { stdio: ["ignore", "pipe", "pipe"] }
    );

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    proc.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    proc.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

    proc.on("error", (err) => {
      reject(new Error(`FFmpeg PCM extraction spawn failed: ${err.message}`));
    });

    proc.on("close", (code) => {
      if (code !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString("utf8");
        reject(
          new Error(
            `FFmpeg PCM extraction exited with code ${code}: ${stderrText.slice(0, 400)}`
          )
        );
        return;
      }
      resolve(Buffer.concat(stdoutChunks));
    });
  });
}

/**
 * Computes active speech intervals ("speech islands") at 20ms resolution from 8kHz mono PCM.
 */
export function detectSpeechIslandsFromPcm(
  pcm: Buffer,
  totalDurationSeconds: number
): SpeechIsland[] {
  const sampleRate = 8000;
  const frameMs = 20;
  const samplesPerFrame = (sampleRate * frameMs) / 1000;
  const totalFrames = Math.floor(pcm.length / 2 / samplesPerFrame);
  if (totalFrames === 0) return [];

  const rms: number[] = [];
  for (let f = 0; f < totalFrames; f++) {
    let sumSq = 0;
    const baseByte = f * samplesPerFrame * 2;
    for (let i = 0; i < samplesPerFrame; i++) {
      const sample = pcm.readInt16LE(baseByte + i * 2) / 32768;
      sumSq += sample * sample;
    }
    rms.push(Math.sqrt(sumSq / samplesPerFrame));
  }

  const sorted = [...rms].sort((a, b) => a - b);
  const p80 = sorted[Math.floor(sorted.length * 0.8)] ?? 0.04;
  if (p80 < 0.002) {
    return [];
  }
  const threshold = Math.max(0.006, p80 * 0.14);

  const active = rms.map((_, idx) => {
    const lo = Math.max(0, idx - 2);
    const hi = Math.min(rms.length - 1, idx + 2);
    for (let k = lo; k <= hi; k++) {
      if (rms[k] >= threshold) return true;
    }
    return false;
  });

  const rawIslands: SpeechIsland[] = [];
  let inSpeech = false;
  let startFrame = 0;
  for (let i = 0; i < active.length; i++) {
    if (active[i] && !inSpeech) {
      inSpeech = true;
      startFrame = i;
    } else if (!active[i] && inSpeech) {
      inSpeech = false;
      rawIslands.push({
        start: Number(((startFrame * frameMs) / 1000).toFixed(3)),
        end: Number(
          Math.min(totalDurationSeconds, (i * frameMs) / 1000).toFixed(3)
        ),
      });
    }
  }
  if (inSpeech) {
    rawIslands.push({
      start: Number(((startFrame * frameMs) / 1000).toFixed(3)),
      end: Number(totalDurationSeconds.toFixed(3)),
    });
  }

  const merged: SpeechIsland[] = [];
  for (const island of rawIslands) {
    const prev = merged[merged.length - 1];
    if (prev && island.start - prev.end < 0.16) {
      prev.end = island.end;
    } else if (island.end - island.start >= 0.08) {
      merged.push({ ...island });
    }
  }

  return merged;
}

/**
 * Probes clip audio duration and acoustic speech intervals for subtitle sync alignment.
 */
export async function analyzeAudioSpeechIslands(audioPath: string): Promise<{
  durationSeconds: number;
  speechIslands: SpeechIsland[];
}> {
  const durationSeconds = await probeMediaDurationSeconds(audioPath);
  const pcm = await extractRawPcmMono8k(audioPath);
  const speechIslands = detectSpeechIslandsFromPcm(pcm, durationSeconds);
  return { durationSeconds, speechIslands };
}

function chooseBestSilenceSplitPoint(params: {
  cursor: number;
  maxEnd: number;
  speechIslands: SpeechIsland[];
}): number {
  const { cursor, maxEnd, speechIslands } = params;
  const minCut = cursor + 8;

  let bestGapMid = -1;
  let bestScore = -Infinity;

  for (let i = 0; i < speechIslands.length - 1; i++) {
    const gapStart = speechIslands[i].end;
    const gapEnd = speechIslands[i + 1].start;
    const gapLen = gapEnd - gapStart;
    if (gapLen < 0.12) continue;

    const mid = (gapStart + gapEnd) / 2;
    if (mid < minCut || mid > maxEnd) continue;

    const lengthScore = gapLen * 4;
    const recencyScore = (mid - minCut) / Math.max(1, maxEnd - minCut);
    const score = lengthScore + recencyScore;
    if (score > bestScore) {
      bestScore = score;
      bestGapMid = mid;
    }
  }

  if (bestGapMid > cursor) {
    return Number(bestGapMid.toFixed(3));
  }

  return Number(maxEnd.toFixed(3));
}

function renderAudioSubSlice(params: {
  inputAudioPath: string;
  outputSlicePath: string;
  startSeconds: number;
  durationSeconds: number;
}): Promise<void> {
  const speechBitrate = process.env.SPEECH_AUDIO_BITRATE?.trim() || "24k";

  return new Promise((resolve, reject) => {
    ffmpeg(params.inputAudioPath)
      .inputOptions([`-ss ${params.startSeconds.toFixed(3)}`])
      .outputOptions([`-t ${params.durationSeconds.toFixed(3)}`])
      .noVideo()
      .audioChannels(1)
      .audioFrequency(16000)
      .audioBitrate(speechBitrate)
      .format("mp3")
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`Audio sub-slice render failed: ${err.message}`))
      )
      .save(params.outputSlicePath);
  });
}

/**
 * Splits a trimmed clip audio file at natural acoustic silences into <=22s sub-slices
 * so multimodal transcription maintains sub-150ms timing without cumulative drift.
 */
export async function splitAudioAtSilenceBoundaries(params: {
  audioPath: string;
  outputDir: string;
  durationSeconds?: number;
  speechIslands?: SpeechIsland[];
  maxSliceSeconds?: number;
}): Promise<AudioSlicePlan[]> {
  const maxSlice = Math.max(12, Math.min(45, params.maxSliceSeconds ?? 22));
  const totalDuration =
    params.durationSeconds ?? (await probeMediaDurationSeconds(params.audioPath));

  if (totalDuration <= maxSlice + 3) {
    return [
      {
        sliceIndex: 0,
        filePath: params.audioPath,
        startOffsetSeconds: 0,
        durationSeconds: Number(totalDuration.toFixed(3)),
      },
    ];
  }

  const islands =
    params.speechIslands ??
    (await analyzeAudioSpeechIslands(params.audioPath)).speechIslands;

  await fs.promises.mkdir(params.outputDir, { recursive: true });

  const boundaries: Array<{ start: number; end: number }> = [];
  let cursor = 0;

  while (cursor < totalDuration - 0.5) {
    if (totalDuration - cursor <= maxSlice + 3) {
      boundaries.push({
        start: Number(cursor.toFixed(3)),
        end: Number(totalDuration.toFixed(3)),
      });
      break;
    }

    const cutPoint = chooseBestSilenceSplitPoint({
      cursor,
      maxEnd: Math.min(totalDuration - 2, cursor + maxSlice),
      speechIslands: islands,
    });

    if (cutPoint <= cursor + 2) {
      const fallbackEnd = Math.min(totalDuration, cursor + maxSlice);
      boundaries.push({
        start: Number(cursor.toFixed(3)),
        end: Number(fallbackEnd.toFixed(3)),
      });
      cursor = fallbackEnd;
    } else {
      boundaries.push({
        start: Number(cursor.toFixed(3)),
        end: cutPoint,
      });
      cursor = cutPoint;
    }
  }

  const plans: AudioSlicePlan[] = [];
  for (let i = 0; i < boundaries.length; i++) {
    const b = boundaries[i];
    const dur = Math.max(0.5, Number((b.end - b.start).toFixed(3)));
    const slicePath = path.join(params.outputDir, `align-slice-${i}.mp3`);
    await renderAudioSubSlice({
      inputAudioPath: params.audioPath,
      outputSlicePath: slicePath,
      startSeconds: b.start,
      durationSeconds: dur,
    });
    const actualDur = await probeMediaDurationSeconds(slicePath);
    plans.push({
      sliceIndex: i,
      filePath: slicePath,
      startOffsetSeconds: b.start,
      durationSeconds: Number(actualDur.toFixed(3)),
    });
  }

  return plans;
}

function computeHybridSeek(startTime: number, endTime: number): {
  preSeek: number;
  innerSeek: number;
  duration: number;
} {
  const safeStart = Math.max(0, startTime);
  const duration = Math.max(0.5, endTime - safeStart);
  const preSeek = Math.max(0, safeStart - 6);
  const innerSeek = Math.max(0, safeStart - preSeek);
  return { preSeek, innerSeek, duration };
}

/**
 * Step 1 of frame-accurate rendering: trims via hybrid pre+post seek and crops to 1080x1920
 * with video and audio timestamps aligned cleanly to t=0.000 before subtitle burning.
 */
export function trimAndCropVerticalClip(params: {
  inputPath: string;
  outputPath: string;
  startTime: number;
  endTime: number;
  hasAudio?: boolean;
  fastIntermediate?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const {
    inputPath,
    outputPath,
    startTime,
    endTime,
    hasAudio = true,
    fastIntermediate = false,
    onProgress,
  } = params;

  const { preSeek, innerSeek, duration } = computeHybridSeek(startTime, endTime);
  const videoFilters = [
    "scale=1080:1920:force_original_aspect_ratio=increase",
    "crop=1080:1920",
    "setsar=1",
  ];

  return new Promise((resolve, reject) => {
    const command = ffmpeg(inputPath)
      .inputOptions([`-ss ${preSeek.toFixed(3)}`])
      .outputOptions([
        `-ss ${innerSeek.toFixed(3)}`,
        `-t ${duration.toFixed(3)}`,
        "-c:v libx264",
        "-preset veryfast",
        `-crf ${fastIntermediate ? "18" : "22"}`,
        "-pix_fmt yuv420p",
        "-movflags +faststart",
      ])
      .videoFilters(videoFilters);

    if (hasAudio) {
      command.audioFilters(["aresample=async=1:first_pts=0"]);
      command.outputOptions(["-c:a aac", "-b:a 128k", "-ac 2"]);
    } else {
      command.noAudio();
    }

    command
      .on("progress", (progress) => {
        if (onProgress && typeof progress.percent === "number") {
          onProgress(Math.min(100, Math.max(0, Math.round(progress.percent))));
        }
      })
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`FFmpeg trim failed: ${err.message}`))
      )
      .save(outputPath);
  });
}

/**
 * Step 2 of frame-accurate rendering: burns .ass subtitles directly onto a 0.000-aligned
 * 1080x1920 clip while stream-copying the exact AAC audio track.
 */
export function burnAssSubtitlesOnClip(params: {
  inputPath: string;
  assPath: string;
  outputPath: string;
  hasAudio?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const {
    inputPath,
    assPath,
    outputPath,
    hasAudio = true,
    onProgress,
  } = params;

  const escapedAss = escapeFfmpegFilterPath(assPath);

  return new Promise((resolve, reject) => {
    const command = ffmpeg(inputPath)
      .videoFilters([`ass=filename='${escapedAss}'`])
      .outputOptions([
        "-c:v libx264",
        "-preset veryfast",
        "-crf 22",
        "-pix_fmt yuv420p",
        "-movflags +faststart",
      ]);

    if (hasAudio) {
      command.outputOptions(["-c:a copy"]);
    } else {
      command.noAudio();
    }

    command
      .on("progress", (progress) => {
        if (onProgress && typeof progress.percent === "number") {
          onProgress(Math.min(100, Math.max(0, Math.round(progress.percent))));
        }
      })
      .on("end", () => resolve())
      .on("error", (err) =>
        reject(new Error(`FFmpeg subtitle burn failed: ${err.message}`))
      )
      .save(outputPath);
  });
}

/**
 * Renders a frame-accurate 9:16 1080x1920 vertical clip with burned-in libass subtitles.
 */
export async function renderVerticalClip(params: {
  inputPath: string;
  assPath: string;
  outputPath: string;
  startTime: number;
  endTime: number;
  hasAudio?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<void> {
  const preSubPath = `${params.outputPath}.presub.mp4`;
  try {
    await trimAndCropVerticalClip({
      inputPath: params.inputPath,
      outputPath: preSubPath,
      startTime: params.startTime,
      endTime: params.endTime,
      hasAudio: params.hasAudio,
      fastIntermediate: true,
      onProgress: params.onProgress
        ? (p) => params.onProgress?.(Math.round(p * 0.5))
        : undefined,
    });

    await burnAssSubtitlesOnClip({
      inputPath: preSubPath,
      assPath: params.assPath,
      outputPath: params.outputPath,
      hasAudio: params.hasAudio,
      onProgress: params.onProgress
        ? (p) => params.onProgress?.(50 + Math.round(p * 0.5))
        : undefined,
    });
  } finally {
    await fs.promises.rm(preSubPath, { force: true }).catch(() => undefined);
  }
}
