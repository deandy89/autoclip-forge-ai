import { NextResponse } from "next/server";
import { z } from "zod";
import { clips, db, projects } from "@/db";
import { BadRequestError, handleApiError } from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import {
  SAMPLE_CLIPS,
  SAMPLE_PROJECT_DURATION_SECONDS,
  SAMPLE_PROJECT_TITLE,
  SAMPLE_SOURCE_VIDEO_KEY,
} from "@/lib/sample-data";

const seedSampleSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
  })
  .optional();

/**
 * POST /api/projects/seed-sample
 * Seeds a pre-processed demo project with 4 playable viral clips without deducting user credits.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser();

    let options: z.infer<typeof seedSampleSchema>;
    const rawBody = await request.text();
    if (rawBody.trim().length > 0) {
      let json: unknown;
      try {
        json = JSON.parse(rawBody);
      } catch {
        throw new BadRequestError("Malformed JSON request body");
      }
      const parsed = seedSampleSchema.safeParse(json);
      if (!parsed.success) {
        throw new BadRequestError("Invalid seed-sample options", parsed.error.issues);
      }
      options = parsed.data;
    }

    const result = await db.transaction(async (tx) => {
      const [createdProject] = await tx
        .insert(projects)
        .values({
          userId: user.id,
          title: options?.title ?? SAMPLE_PROJECT_TITLE,
          sourceVideoKey: SAMPLE_SOURCE_VIDEO_KEY,
          durationSeconds: SAMPLE_PROJECT_DURATION_SECONDS,
          status: "completed",
          progress: 100,
        })
        .returning();

      const insertedClips = await tx
        .insert(clips)
        .values(
          SAMPLE_CLIPS.map((clip) => ({
            projectId: createdProject.id,
            title: clip.title,
            viralScore: clip.viralScore,
            viralReason: clip.viralReason,
            startTime: clip.startTime,
            endTime: clip.endTime,
            captionStyle: clip.captionStyle,
            renderedVideoKey: clip.renderedVideoKey,
            transcriptWords: clip.transcriptWords,
            status: "ready" as const,
          }))
        )
        .returning();

      return { project: createdProject, clips: insertedClips };
    });

    return NextResponse.json(
      {
        project: result.project,
        clips: result.clips,
        seeded: true,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
