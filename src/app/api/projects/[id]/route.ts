import { desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { clips, db, projects } from "@/db";
import {
  ForbiddenError,
  handleApiError,
  NotFoundError,
  parseJsonBody,
  parseUuidParam,
} from "@/lib/api-utils";
import { requireAuthenticatedUser } from "@/lib/auth";
import { resolvePlayableMediaUrl } from "@/lib/r2";

const updateProjectSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title cannot be empty")
    .max(200, "Title must be 200 characters or fewer"),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * GET /api/projects/[id]
 * Returns project metadata, ordered viral clips, and playable media URLs for the workspace.
 */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser();
    const { id } = await context.params;
    const projectId = parseUuidParam(id, "projectId");

    const project = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
      with: {
        clips: {
          orderBy: [desc(clips.viralScore)],
        },
      },
    });

    if (!project) {
      throw new NotFoundError("Project not found");
    }

    if (project.userId !== user.id) {
      throw new ForbiddenError();
    }

    const sourceVideoUrl = await resolvePlayableMediaUrl(
      project.sourceVideoKey.startsWith("youtube:")
        ? null
        : project.sourceVideoKey
    );

    const clipsWithUrls = await Promise.all(
      project.clips.map(async (clip) => ({
        ...clip,
        renderedVideoUrl: await resolvePlayableMediaUrl(clip.renderedVideoKey),
      }))
    );

    return NextResponse.json(
      {
        project: {
          ...project,
          sourceVideoUrl,
        },
        clips: clipsWithUrls,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * PATCH /api/projects/[id]
 * Updates editable project fields (currently title).
 */
export async function PATCH(request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser();
    const { id } = await context.params;
    const projectId = parseUuidParam(id, "projectId");
    const body = await parseJsonBody(request, updateProjectSchema);

    const existing = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    if (!existing) {
      throw new NotFoundError("Project not found");
    }

    if (existing.userId !== user.id) {
      throw new ForbiddenError();
    }

    const [updated] = await db
      .update(projects)
      .set({ title: body.title })
      .where(eq(projects.id, projectId))
      .returning();

    return NextResponse.json({ project: updated }, { status: 200 });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * DELETE /api/projects/[id]
 * Deletes a project and cascades to all associated clips.
 */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const user = await requireAuthenticatedUser();
    const { id } = await context.params;
    const projectId = parseUuidParam(id, "projectId");

    const existing = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    if (!existing) {
      throw new NotFoundError("Project not found");
    }

    if (existing.userId !== user.id) {
      throw new ForbiddenError();
    }

    await db.delete(projects).where(eq(projects.id, projectId));

    return NextResponse.json(
      { deleted: true, id: projectId },
      { status: 200 }
    );
  } catch (error) {
    return handleApiError(error);
  }
}
