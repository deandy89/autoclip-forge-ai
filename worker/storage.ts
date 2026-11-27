import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { getR2Client } from "../src/lib/r2";

const execFileAsync = promisify(execFile);

function resolveYtDlpExecutable(): string {
  const configured = process.env.YTDLP_PATH?.trim();
  if (configured) return configured;

  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const wingetShim = path.join(
      process.env.LOCALAPPDATA,
      "Microsoft",
      "WinGet",
      "Links",
      "yt-dlp.exe"
    );
    if (fs.existsSync(wingetShim)) {
      return wingetShim;
    }

    const wingetPackagesDir = path.join(
      process.env.LOCALAPPDATA,
      "Microsoft",
      "WinGet",
      "Packages"
    );
    if (fs.existsSync(wingetPackagesDir)) {
      for (const entry of fs.readdirSync(wingetPackagesDir)) {
        if (entry.toLowerCase().startsWith("yt-dlp.yt-dlp")) {
          const candidate = path.join(wingetPackagesDir, entry, "yt-dlp.exe");
          if (fs.existsSync(candidate)) {
            return candidate;
          }
        }
      }
    }
  }

  return "yt-dlp";
}

/**
 * Downloads a source video from Cloudflare R2, HTTPS URL, or YouTube URL into a local temp path.
 */
export async function downloadSourceVideo(params: {
  sourceVideoKey: string;
  sourceUrl?: string;
  destinationPath: string;
}): Promise<void> {
  const { sourceVideoKey, sourceUrl, destinationPath } = params;

  if (sourceVideoKey.startsWith("youtube:") || sourceUrl) {
    const url = sourceUrl ?? sourceVideoKey.replace(/^youtube:/, "");
    const ytDlpBin = resolveYtDlpExecutable();
    const args = [
      "--no-playlist",
      "--force-overwrites",
      "-f",
      "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
      "--merge-output-format",
      "mp4",
      ...(process.env.FFMPEG_PATH?.trim()
        ? ["--ffmpeg-location", process.env.FFMPEG_PATH.trim()]
        : []),
      "-o",
      destinationPath,
      url,
    ];

    try {
      await execFileAsync(ytDlpBin, args, { timeout: 10 * 60 * 1000 });
      return;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Failed to download YouTube URL via yt-dlp (${reason}). Ensure yt-dlp is installed in the worker environment or upload an MP4 directly.`
      );
    }
  }

  if (
    sourceVideoKey.startsWith("http://") ||
    sourceVideoKey.startsWith("https://")
  ) {
    const response = await fetch(sourceVideoKey);
    if (!response.ok || !response.body) {
      throw new Error(
        `Failed to download remote video (${response.status} ${response.statusText})`
      );
    }
    const readable = Readable.fromWeb(
      response.body as unknown as import("node:stream/web").ReadableStream
    );
    await pipeline(readable, fs.createWriteStream(destinationPath));
    return;
  }

  const { client, config } = getR2Client();
  const result = await client.send(
    new GetObjectCommand({
      Bucket: config.bucketName,
      Key: sourceVideoKey,
    })
  );

  if (!result.Body) {
    throw new Error(`R2 object not found: ${sourceVideoKey}`);
  }

  const bodyStream = result.Body as NodeJS.ReadableStream;
  await pipeline(bodyStream, fs.createWriteStream(destinationPath));
}

/**
 * Uploads a rendered vertical MP4 clip to Cloudflare R2 and returns the object key.
 */
export async function uploadRenderedClip(params: {
  localPath: string;
  userId: string;
  projectId: string;
  clipId: string;
}): Promise<string> {
  const { client, config } = getR2Client();
  const key = `renders/${params.userId}/${params.projectId}/${params.clipId}-${Date.now()}.mp4`;
  const fileStream = fs.createReadStream(params.localPath);

  await client.send(
    new PutObjectCommand({
      Bucket: config.bucketName,
      Key: key,
      Body: fileStream,
      ContentType: "video/mp4",
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  return key;
}
