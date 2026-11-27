import { and, desc, eq, ilike } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { clips, db, projects, projectStatusEnum } from "@/db";
import {
  BadRequestError,
  ForbiddenError,
  handleApiError,
  parseJsonBody,
  ServiceUnavailableError,
} from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import {
  calculateRequiredCreditMinutes,
  deductCreditsTx,
  refundCredits,
} from "@/lib/credits";
import { enqueueProcessVideoJob } from "@/lib/queue";

const YOUTUBE_HOSTNAMES = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
]);

const listProjectsQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(projectStatusEnum.enumValues).optional(),
});

const createProjectSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Project title is required")
      .max(200, "Project title must be 200 characters or fewer"),
    sourceVideoKey: z.string().trim().min(1).max(500).optional(),
    youtubeUrl: z
      .string()
      .trim()
      .url("youtubeUrl must be a valid URL")
      .refine((url) => {
        try {
          const parsed = new URL(url);
          return YOUTUBE_HOSTNAMES.has(parsed.hostname.toLowerCase());
        } catch {
          return false;
        }
      }, "URL must be a valid youtube.com or youtu.be link")
      .optional(),
    durationSeconds: z
      .number()
      .finite()
      .nonnegative("durationSeconds cannot be negative")
      .max(14400, "Maximum supported video duration is 4 hours (14400s)")
      .optional(),
  })
  .refine((data) => Boolean(data.sourceVideoKey || data.youtubeUrl), {
    message: "Provide either sourceVideoKey (R2 upload) or youtubeUrl",
  });

/**
 * GET /api/projects
 * Lists all projects owned by the authenticated user with clip counts and live credits.
 */
export async function GET(request: Request) {
  try {
    const user = await requireAuthenticatedUser();
    const { searchParams } = new URL(request.url);

    const parsedQuery = listProjectsQuerySchema.safeParse({
      search: searchParams.get("search") || undefined,
      status: searchParams.get("status") || undefined,
    });

    if (!parsedQuery.success) {
      throw new BadRequestError(
        "Invalid query parameters",
        parsedQuery.error.issues
      );
    }

    const conditions = [eq(projects.userId, user.id)];
    if (parsedQuery.data.search) {
      conditions.push(ilike(projects.title, `%${parsedQuery.data.search}%`));
    }
    if (parsedQuery.data.status) {
      conditions.push(eq(projects.status, parsedQuery.data.status));
    }

    const rows = await db.query.projects.findMany({
      where: and(...conditions),
      orderBy: [desc(projects.createdAt)],
      with: {
        clips: {
          orderBy: [desc(clips.viralScore)],
        },
      },
    });

    return NextResponse.json(
      {
        projects: rows,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          creditMinutes: user.creditMinutes,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * POST /api/projects
 * Deducts credit minutes atomically, creates a project, and enqueues a BullMQ processing job.
 */
export async function POST(request: Request) {
  try {
    const user = await requireAuthenticatedUser();
    const body = await parseJsonBody(request, createProjectSchema);

    if (
      body.sourceVideoKey &&
      !body.sourceVideoKey.startsWith(`uploads/${user.id}/`)
    ) {
      throw new ForbiddenError(
        "sourceVideoKey must belong to your authenticated upload namespace"
      );
    }

    const durationSeconds = Math.round(body.durationSeconds ?? 60);
    const requiredMinutes = calculateRequiredCreditMinutes(durationSeconds);
    const sourceVideoKey = body.sourceVideoKey ?? `youtube:${body.youtubeUrl!}`;

    const { project, remainingCredits } = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(projects)
        .values({
          userId: user.id,
          title: body.title,
          sourceVideoKey,
          sourceUrl: body.youtubeUrl ?? null,
          durationSeconds,
          status: "queued",
          progress: 0,
        })
        .returning();

      const createdProject = inserted[0];

      const updatedUser = await deductCreditsTx(tx, {
        userId: user.id,
        minutes: requiredMinutes,
        referenceId: createdProject.id,
      });

      return {
        project: createdProject,
        remainingCredits: updatedUser.creditMinutes,
      };
    });

    let jobId: string;
    try {
      jobId = await enqueueProcessVideoJob({
        projectId: project.id,
        userId: user.id,
        sourceVideoKey: project.sourceVideoKey,
        sourceUrl: body.youtubeUrl,
        title: project.title,
        durationSeconds: project.durationSeconds,
      });
    } catch (queueError) {
      console.error("[ClipForge Queue Error]", queueError);

      await db
        .update(projects)
        .set({
          status: "failed",
          errorMessage:
            "Failed to dispatch background processing job. Credits were refunded.",
        })
        .where(eq(projects.id, project.id));

      await refundCredits({
        userId: user.id,
        minutes: requiredMinutes,
        referenceId: project.id,
      });

      throw new ServiceUnavailableError(
        "Background job queue is unavailable. Your credits have been refunded."
      );
    }

    return NextResponse.json(
      {
        project,
        jobId,
        deductedMinutes: requiredMinutes,
        remainingCredits,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
