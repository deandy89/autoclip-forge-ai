import { NextResponse } from "next/server";
import { z } from "zod";
import { handleApiError, parseJsonBody } from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  buildSourceVideoKey,
  createPresignedUploadUrl,
  MAX_VIDEO_UPLOAD_BYTES,
} from "@/lib/r2";

const presignedUploadSchema = z.object({
  filename: z
    .string()
    .trim()
    .min(1, "Filename is required")
    .max(255, "Filename must be under 255 characters"),
  contentType: z.enum(ALLOWED_VIDEO_CONTENT_TYPES, {
    errorMap: () => ({
      message: `Unsupported video format. Allowed: ${ALLOWED_VIDEO_CONTENT_TYPES.join(", ")}`,
    }),
  }),
  fileSize: z
    .number()
    .int("fileSize must be an integer in bytes")
    .positive("fileSize must be greater than 0")
    .max(
      MAX_VIDEO_UPLOAD_BYTES,
      `File size exceeds limit of ${MAX_VIDEO_UPLOAD_BYTES / (1024 * 1024 * 1024)} GB`
    ),
});

/**
 * POST /api/upload/presigned
 * Issues a scoped Cloudflare R2 presigned PUT URL for direct client video uploads.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await parseJsonBody(request, presignedUploadSchema);

    const objectKey = buildSourceVideoKey(
      user.id,
      body.filename,
      body.contentType
    );

    const presigned = await createPresignedUploadUrl({
      key: objectKey,
      contentType: body.contentType,
      contentLength: body.fileSize,
    });

    return NextResponse.json(
      {
        uploadUrl: presigned.uploadUrl,
        objectKey: presigned.objectKey,
        expiresIn: presigned.expiresIn,
        maxBytes: MAX_VIDEO_UPLOAD_BYTES,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
