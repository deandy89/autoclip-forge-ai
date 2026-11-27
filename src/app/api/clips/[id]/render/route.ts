import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { captionStyleEnum, clips, db } from "@/db";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
  NotFoundError,
  parseJsonBody,
  parseUuidParam,
  ServiceUnavailableError,
} from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import { enqueueRenderClipJob } from "@/lib/queue";

const transcriptWordSchema = z
  .object({
    word: z.string().trim().min(1, "Word text cannot be empty").max(120),
    start: z.number().finite().nonnegative(),
    end: z.number().finite().nonnegative(),
  })
  .refine((w) => w.end >= w.start, {
    message: "Word end timestamp must be >= start timestamp",
  });

const renderClipSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  startTime: z.number().finite().nonnegative().optional(),
  endTime: z.number().finite().positive().optional(),
  captionStyle: z.enum(captionStyleEnum.enumValues).optional(),
  transcriptWords: z.array(transcriptWordSchema).min(1).max(2000).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/clips/[id]/render
 * Persists user trim, caption, or style edits on a clip and enqueues a BullMQ FFmpeg re-render job.
 */
export async function POST(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser();
    const { id } = await context.params;
    const clipId = parseUuidParam(id, "clipId");
    const body = await parseJsonBody(request, renderClipSchema);

    const existingClip = await db.query.clips.findFirst({
      where: eq(clips.id, clipId),
      with: {
        project: true,
      },
    });

    if (!existingClip) {
      throw new NotFoundError("Clip not found");
    }

    if (existingClip.project.userId !== user.id) {
      throw new ForbiddenError();
    }

    const nextStartTime = body.startTime ?? existingClip.startTime;
    const nextEndTime = body.endTime ?? existingClip.endTime;

    if (nextEndTime <= nextStartTime) {
      throw new BadRequestError("endTime must be strictly greater than startTime");
    }

    const clipDuration = nextEndTime - nextStartTime;
    if (clipDuration < 1 || clipDuration > 180) {
      throw new BadRequestError(
        "Clip duration must be between 1 and 180 seconds"
      );
    }

    if (
      existingClip.project.durationSeconds > 0 &&
      nextEndTime > existingClip.project.durationSeconds + 0.5
    ) {
      throw new BadRequestError(
        `endTime (${nextEndTime}s) exceeds project duration (${existingClip.project.durationSeconds}s)`
      );
    }

    const previousStatus = existingClip.status;
    const nextCaptionStyle = body.captionStyle ?? existingClip.captionStyle;
    const nextTranscriptWords =
      body.transcriptWords ?? existingClip.transcriptWords;

    const [updatedClip] = await db
      .update(clips)
      .set({
        title: body.title ?? existingClip.title,
        startTime: nextStartTime,
        endTime: nextEndTime,
        captionStyle: nextCaptionStyle,
        transcriptWords: nextTranscriptWords,
        status: "rendering",
      })
      .where(eq(clips.id, clipId))
      .returning();

    let jobId: string;
    try {
      jobId = await enqueueRenderClipJob({
        clipId: updatedClip.id,
        projectId: updatedClip.projectId,
        userId: user.id,
        startTime: updatedClip.startTime,
        endTime: updatedClip.endTime,
        captionStyle: updatedClip.captionStyle,
        transcriptWords: updatedClip.transcriptWords,
      });
    } catch (queueError) {
      console.error("[ClipForge Render Queue Error]", queueError);

      await db
        .update(clips)
        .set({ status: previousStatus })
        .where(eq(clips.id, clipId));

      throw new ServiceUnavailableError(
        "Render queue is temporarily unavailable. Clip status was restored."
      );
    }

    return NextResponse.json(
      {
        clip: updatedClip,
        jobId,
        queued: true,
      },
      { status: 202 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
