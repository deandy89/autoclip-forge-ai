"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Film,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { UploadVideoModal } from "@/components/dashboard/upload-video-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { Clip, Project, ProjectStatus } from "@/db/schema";
import { formatDuration } from "@/lib/utils";

interface ProjectWithClips extends Project {
  clips: Clip[];
}

interface DashboardUser {
  id: string;
  email: string;
  name: string;
  creditMinutes: number;
}

const ACTIVE_STATUSES = new Set<ProjectStatus>([
  "queued",
  "transcribing",
  "analyzing",
  "rendering",
]);

function renderStatusBadge(project: ProjectWithClips) {
  switch (project.status) {
    case "queued":
      return (
        <Badge variant="secondary" className="gap-1.5">
          <Loader2 className="h-3 w-3 animate-spin text-slate-500" />
          Queued
        </Badge>
      );
    case "transcribing":
      return (
        <Badge className="gap-1.5 border-amber-200 bg-amber-50 text-amber-800">
          <Loader2 className="h-3 w-3 animate-spin" />
          Transcribing...
        </Badge>
      );
    case "analyzing":
      return (
        <Badge className="gap-1.5 border-blue-200 bg-blue-50 text-blue-800">
          <Loader2 className="h-3 w-3 animate-spin" />
          Analyzing Hooks...
        </Badge>
      );
    case "rendering":
      return (
        <Badge className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700">
          <Loader2 className="h-3 w-3 animate-spin" />
          Rendering {project.progress}%
        </Badge>
      );
    case "completed":
      return (
        <Badge variant="emerald" className="gap-1.5">
          <CheckCircle2 className="h-3 w-3" />
          Completed
        </Badge>
      );
    case "failed":
      return (
        <Badge variant="destructive" className="gap-1.5">
          <AlertCircle className="h-3 w-3" />
          Failed
        </Badge>
      );
  }
}

export function DashboardClient() {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectWithClips[]>([]);
  const [user, setUser] = useState<DashboardUser | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [seedingSample, setSeedingSample] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchProjects = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/projects", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to load projects");
      }
      setProjects(data.projects ?? []);
      setUser(data.user ?? null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load projects"
      );
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  const hasActiveJobs = useMemo(
    () => projects.some((p) => ACTIVE_STATUSES.has(p.status)),
    [projects]
  );

  // Poll every 3 seconds while any project is queued, transcribing, analyzing, or rendering
  useEffect(() => {
    if (!hasActiveJobs) return;
    const interval = setInterval(() => {
      void fetchProjects(true);
    }, 3000);
    return () => clearInterval(interval);
  }, [hasActiveJobs, fetchProjects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((project) =>
      project.title.toLowerCase().includes(q)
    );
  }, [projects, searchQuery]);

  async function handleSeedSample() {
    setSeedingSample(true);
    setError(null);
    try {
      const response = await fetch("/api/projects/seed-sample", {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to seed sample project");
      }
      await fetchProjects(true);
      router.push(`/dashboard/projects/${data.project.id}`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not seed sample project"
      );
      setSeedingSample(false);
    }
  }

  async function handleDeleteProject(projectId: string) {
    setDeletingId(projectId);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "DELETE",
      });
      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to delete project");
      }
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to delete project"
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <DashboardShell
      creditMinutes={user?.creditMinutes ?? null}
      userName={user?.name}
      userEmail={user?.email}
    >
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-4 py-3.5 backdrop-blur-xs sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative max-w-md flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search projects..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={handleSeedSample}
              disabled={seedingSample}
            >
              {seedingSample ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4 text-primary" />
              )}
              {seedingSample
                ? "Seeding Sample..."
                : "Try Instant Sample Project"}
            </Button>

            <Button type="button" onClick={() => setUploadModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New Video
            </Button>
          </div>
        </div>
      </header>

      {/* Main Dashboard Body */}
      <main id="projects" className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Video Projects
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Upload long-form recordings or launch an instant sample project to
              open the 3-column Clip Workspace.
            </p>
          </div>

          {hasActiveJobs && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Live polling every 3s
            </span>
          )}
        </div>

        {/* Error State */}
        {error && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void fetchProjects()}
            >
              Retry
            </Button>
          </div>
        )}

        {/* Loading Skeletons */}
        {loading ? (
          <div className="grid gap-4 md:grid-cols-2">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Card key={idx} className="bg-background p-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-5 w-24 rounded-full" />
                  </div>
                  <Skeleton className="h-4 w-36" />
                  <div className="flex justify-between pt-2">
                    <Skeleton className="h-9 w-32" />
                    <Skeleton className="h-9 w-9" />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        ) : filteredProjects.length === 0 ? (
          /* Empty State */
          <Card className="border-dashed bg-background">
            <CardContent className="flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-primary">
                <Film className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-foreground">
                {searchQuery
                  ? "No matching projects found"
                  : "No video projects yet"}
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                {searchQuery
                  ? "Try clearing your search filter or upload a new long-form video."
                  : "Try our pre-processed sample project with 4 ready-to-play clips, or upload your own MP4 / YouTube link."}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSeedSample}
                  disabled={seedingSample}
                >
                  <Sparkles className="h-4 w-4 text-primary" />
                  Try Instant Sample Project
                </Button>
                <Button type="button" onClick={() => setUploadModalOpen(true)}>
                  <Plus className="h-4 w-4" />
                  New Video
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          /* Project Cards Grid */
          <div className="grid gap-4 md:grid-cols-2">
            {filteredProjects.map((project) => {
              const readyClipsCount = project.clips.filter(
                (c) => c.status === "ready"
              ).length;
              const topScore = project.clips[0]?.viralScore;

              return (
                <Card
                  key={project.id}
                  className="bg-background transition-shadow hover:shadow-md"
                >
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-semibold text-foreground">
                          {project.title}
                        </h2>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Clock className="h-3.5 w-3.5" />
                            {formatDuration(project.durationSeconds)}
                          </span>
                          <span>
                            {project.clips.length} clip
                            {project.clips.length === 1 ? "" : "s"}
                            {project.clips.length > 0
                              ? ` (${readyClipsCount} ready)`
                              : ""}
                          </span>
                          {topScore && (
                            <span className="font-medium text-emerald-700">
                              Top Viral Score: {topScore}
                            </span>
                          )}
                        </div>
                      </div>

                      {renderStatusBadge(project)}
                    </div>

                    {project.status === "failed" && project.errorMessage && (
                      <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                        {project.errorMessage}
                      </p>
                    )}

                    <div className="mt-5 flex items-center justify-between gap-3 border-t border-border pt-3.5">
                      <span className="text-xs text-muted-foreground">
                        {new Date(project.createdAt).toLocaleDateString(
                          undefined,
                          {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          }
                        )}
                      </span>

                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${project.title}`}
                          disabled={deletingId === project.id}
                          onClick={() => void handleDeleteProject(project.id)}
                        >
                          {deletingId === project.id ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                          )}
                        </Button>

                        <Button asChild size="sm">
                          <Link href={`/dashboard/projects/${project.id}`}>
                            Open Workspace
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </main>

      <UploadVideoModal
        open={uploadModalOpen}
        onOpenChange={setUploadModalOpen}
        availableCredits={user?.creditMinutes ?? 30}
        onCreated={() => fetchProjects(true)}
      />
    </DashboardShell>
  );
}
