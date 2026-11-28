import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ServiceUnavailableError } from "@/lib/api-utils";

export const ALLOWED_VIDEO_CONTENT_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-matroska",
] as const;

export type AllowedVideoContentType =
  (typeof ALLOWED_VIDEO_CONTENT_TYPES)[number];

export const MAX_VIDEO_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

const EXTENSION_BY_CONTENT_TYPE: Record<AllowedVideoContentType, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
};

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicUrl?: string;
}

const globalForR2 = globalThis as unknown as {
  r2Client: S3Client | undefined;
};

function isUsablePublicCdnUrl(urlValue?: string): string | undefined {
  if (!urlValue) return undefined;
  try {
    const parsed = new URL(urlValue);
    // The S3 API endpoint (*.r2.cloudflarestorage.com) requires SigV4 auth and is never public.
    if (parsed.hostname.endsWith(".r2.cloudflarestorage.com")) {
      return undefined;
    }
    return urlValue.replace(/\/$/, "");
  } catch {
    return undefined;
  }
}

function readR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();

  if (
    !accountId ||
    !accessKeyId ||
    !secretAccessKey ||
    !bucketName ||
    accountId === "your_cloudflare_account_id"
  ) {
    return null;
  }

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    publicUrl: isUsablePublicCdnUrl(process.env.R2_PUBLIC_URL?.trim()),
  };
}

function getRequiredR2Config(): R2Config {
  const config = readR2Config();
  if (!config) {
    throw new ServiceUnavailableError(
      "Cloudflare R2 storage is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME.",
      { missingService: "cloudflare_r2" }
    );
  }
  return config;
}

export function getR2Client(): { client: S3Client; config: R2Config } {
  const config = getRequiredR2Config();

  if (!globalForR2.r2Client) {
    globalForR2.r2Client = new S3Client({
      region: "auto",
      endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  return { client: globalForR2.r2Client, config };
}

/**
 * Generates an isolated object storage key scoped to the uploading user.
 */
export function buildSourceVideoKey(
  userId: string,
  filename: string,
  contentType: AllowedVideoContentType
): string {
  const rawExt = filename.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "");
  const ext = rawExt || EXTENSION_BY_CONTENT_TYPE[contentType];
  return `uploads/${userId}/${crypto.randomUUID()}.${ext}`;
}

/**
 * Creates a short-lived presigned PUT URL for direct browser-to-R2 video uploads.
 */
export async function createPresignedUploadUrl(params: {
  key: string;
  contentType: AllowedVideoContentType;
  contentLength: number;
  expiresInSeconds?: number;
}): Promise<{ uploadUrl: string; objectKey: string; expiresIn: number }> {
  const { client, config } = getR2Client();
  const expiresIn = params.expiresInSeconds ?? 900;

  const command = new PutObjectCommand({
    Bucket: config.bucketName,
    Key: params.key,
    ContentType: params.contentType,
    ContentLength: params.contentLength,
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn,
  });

  return {
    uploadUrl,
    objectKey: params.key,
    expiresIn,
  };
}

const LEGACY_BROKEN_SAMPLE_URL_PREFIX =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/";

/**
 * Resolves an R2 object key, public CDN URL, or local sample path to a playable video URL.
 */
export async function resolvePlayableMediaUrl(
  keyOrUrl: string | null | undefined,
  expiresInSeconds = 3600
): Promise<string | null> {
  if (!keyOrUrl) {
    return null;
  }

  if (keyOrUrl.startsWith(LEGACY_BROKEN_SAMPLE_URL_PREFIX)) {
    return "/sample/sample-clip.mp4";
  }

  if (
    keyOrUrl.startsWith("http://") ||
    keyOrUrl.startsWith("https://") ||
    keyOrUrl.startsWith("/")
  ) {
    return keyOrUrl;
  }

  const config = readR2Config();
  if (!config) {
    return null;
  }

  if (config.publicUrl) {
    return `${config.publicUrl.replace(/\/$/, "")}/${keyOrUrl}`;
  }

  const { client } = getR2Client();
  const command = new GetObjectCommand({
    Bucket: config.bucketName,
    Key: keyOrUrl,
  });

  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}
