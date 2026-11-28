"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Sparkles,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import { CaptionOverlay } from "@/components/caption-overlay";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  CaptionStyle,
  Clip,
  Project,
  ProjectStatus,
  TranscriptWord,
} from "@/db/schema";
import { CAPTION_STYLE_OPTIONS, getCaptionStyleLabel } from "@/lib/captions";
import { cn, formatDuration } from "@/lib/utils";

interface WorkspaceClip extends Clip {
  renderedVideoUrl: string | null;
}

interface WorkspaceProject extends Project {
  sourceVideoUrl: string | null;
}

interface ClipWorkspaceClientProps {
  projectId: string;
}

const ACTIVE_PROJECT_STATUSES = new Set<ProjectStatus>([
  "queued",
  "transcribing",
  "analyzing",
  "rendering",
]);

function triggerBrowserDownload(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function ClipWorkspaceClient({ projectId }: ClipWorkspaceClientProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [project, setProject] = useState<WorkspaceProject | null>(null);
  const [clips, setClips] = useState<WorkspaceClip[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Live editable draft state for the currently selected clip
  const [draftTitle, setDraftTitle] = useState("");
  const [draftStartTime, setDraftStartTime] = useState(0);
  const [draftEndTime, setDraftEndTime] = useState(15);
  const [draftStyle, setDraftStyle] = useState<CaptionStyle>("hormozi_green");
  const [draftWords, setDraftWords] = useState<TranscriptWord[]>([]);

  // Video player UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoElementDuration, setVideoElementDuration] = useState(15);
  const [isSubmittingRender, setIsSubmittingRender] = useState(false);
  const [forceDraftOverlay, setForceDraftOverlay] = useState(false);
  const [isDirtyDraft, setIsDirtyDraft] = useState(false);
  const lastClipIdRef = useRef<string | null>(null);

  const fetchWorkspace = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);

      try {
        const res = await fetch(`/api/projects/${projectId}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to load Clip Workspace");
        }

        setProject(data.project);
        const loadedClips: WorkspaceClip[] = data.clips ?? [];
        setClips(loadedClips);

        setSelectedClipId((prev) => {
          if (prev && loadedClips.some((c) => c.id === prev)) return prev;
          return loadedClips[0]?.id ?? null;
        });
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load Clip Workspace"
        );
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void fetchWorkspace();
  }, [fetchWorkspace]);

  const activeClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) ?? clips[0] ?? null,
    [clips, selectedClipId]
  );

  // Sync draft editor state whenever selected clip changes or polling refreshes server clip without local edits
  useEffect(() => {
    if (!activeClip) return;
    const switchedClip = lastClipIdRef.current !== activeClip.id;
    if (!switchedClip && isDirtyDraft) return;

    lastClipIdRef.current = activeClip.id;
    setDraftTitle(activeClip.title);
    setDraftStartTime(activeClip.startTime);
    setDraftEndTime(activeClip.endTime);
    setDraftStyle(activeClip.captionStyle);
    setDraftWords(activeClip.transcriptWords ?? []);
    if (switchedClip) {
      setIsPlaying(false);
      setVideoCurrentTime(0);
      setActionError(null);
      setForceDraftOverlay(false);
      setIsDirtyDraft(false);
    }
  }, [
    activeClip,
    isDirtyDraft,
  ]);

  // Auto-poll every 3s while project is processing or any clip is rendering
  const isActivelyProcessing = useMemo(() => {
    const projectActive =
      project !== null && ACTIVE_PROJECT_STATUSES.has(project.status);
    const anyClipRendering = clips.some((c) => c.status === "rendering");
    return projectActive || anyClipRendering;
  }, [project, clips]);

  useEffect(() => {
    if (!isActivelyProcessing) return;
    const interval = setInterval(() => {
      void fetchWorkspace(true);
    }, 3000);
    return () => clearInterval(interval);
  }, [isActivelyProcessing, fetchWorkspace]);

  const hasBurnedInCaptions = Boolean(
    activeClip?.renderedVideoKey &&
      !activeClip.renderedVideoKey.startsWith("http://") &&
      !activeClip.renderedVideoKey.startsWith("https://") &&
      !activeClip.renderedVideoKey.startsWith("/")
  );

  const hasDraftEdits = useMemo(() => {
    if (!activeClip) return false;
    if (draftStyle !== activeClip.captionStyle) return true;
    if (Math.abs(draftStartTime - activeClip.startTime) > 0.05) return true;
    if (Math.abs(draftEndTime - activeClip.endTime) > 0.05) return true;
    const origWords = activeClip.transcriptWords ?? [];
    if (draftWords.length !== origWords.length) return true;
    return draftWords.some(
      (w, i) =>
        w.word !== origWords[i]?.word ||
        w.start !== origWords[i]?.start ||
        w.end !== origWords[i]?.end
    );
  }, [activeClip, draftStyle, draftStartTime, draftEndTime, draftWords]);

  // Avoid double captions: hide live HTML overlay when playing an MP4 that already has burned-in FFmpeg subtitles,
  // unless we can fall back to the clean un-captioned sourceVideoUrl or the user explicitly toggles draft preview.
  const canPreviewCleanSource = Boolean(project?.sourceVideoUrl);
  const preferCleanSourcePreview =
    hasBurnedInCaptions && hasDraftEdits && canPreviewCleanSource;

  const usingRenderedUrl = Boolean(
    activeClip?.renderedVideoUrl && !preferCleanSourcePreview
  );
  const playerSrc = usingRenderedUrl
    ? (activeClip?.renderedVideoUrl ?? null)
    : (project?.sourceVideoUrl ?? activeClip?.renderedVideoUrl ?? null);

  const showLiveCaptionOverlay =
    !usingRenderedUrl || !hasBurnedInCaptions || forceDraftOverlay;

  // High-frequency requestAnimationFrame sync for crisp word-by-word captions
  useEffect(() => {
    let rafId = 0;
    const syncTime = () => {
      const el = videoRef.current;
      if (el) {
        setVideoCurrentTime(el.currentTime);
        if (isPlaying && !usingRenderedUrl && el.currentTime >= draftEndTime) {
          el.currentTime = draftStartTime;
        }
      }
      if (isPlaying) {
        rafId = requestAnimationFrame(syncTime);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(syncTime);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, usingRenderedUrl, draftStartTime, draftEndTime]);

  const currentSourceSeconds = useMemo(() => {
    if (!activeClip) return 0;
    return usingRenderedUrl
      ? draftStartTime + videoCurrentTime
      : videoCurrentTime;
  }, [activeClip, usingRenderedUrl, draftStartTime, videoCurrentTime]);

  const timelineMax = useMemo(() => {
    const projectMax = project?.durationSeconds ?? 0;
    const clipMax = activeClip?.endTime ?? 60;
    return Math.max(projectMax, Math.ceil(clipMax) + 5, 30);
  }, [project?.durationSeconds, activeClip?.endTime]);

  const clipDuration = Math.max(0.5, draftEndTime - draftStartTime);

  const bulkTranscriptText = useMemo(
    () => draftWords.map((w) => w.word).join(" "),
    [draftWords]
  );

  function handleBulkTranscriptChange(nextText: string) {
    setIsDirtyDraft(true);
    const tokens = nextText
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (tokens.length === 0) {
      setDraftWords([]);
      return;
    }

    if (tokens.length === draftWords.length) {
      setDraftWords(
        draftWords.map((item, idx) => ({
          ...item,
          word: tokens[idx],
        }))
      );
      return;
    }

    const totalRange = Math.max(1, draftEndTime - draftStartTime);
    const step = totalRange / tokens.length;
    setDraftWords(
      tokens.map((word, idx) => ({
        word,
        start: Number((draftStartTime + idx * step).toFixed(2)),
        end: Number((draftStartTime + (idx + 0.85) * step).toFixed(2)),
      }))
    );
  }

  function handleWordTextEdit(index: number, nextWord: string) {
    setIsDirtyDraft(true);
    setDraftWords((prev) =>
      prev.map((item, idx) =>
        idx === index ? { ...item, word: nextWord } : item
      )
    );
  }

  function handleSeekToWord(word: TranscriptWord) {
    const el = videoRef.current;
    if (!el) return;
    const target = usingRenderedUrl
      ? Math.max(0, word.start - draftStartTime)
      : word.start;
    el.currentTime = target;
    setVideoCurrentTime(target);
  }

  function togglePlayPause() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      if (!usingRenderedUrl && el.currentTime < draftStartTime) {
        el.currentTime = draftStartTime;
      }
      setActionError(null);
      void el.play().then(
        () => {
          setIsPlaying(true);
        },
        (err) => {
          setIsPlaying(false);
          if (err instanceof DOMException && err.name === "AbortError") {
            return;
          }
          setActionError(
            "Unable to play video stream. Verify media access or refresh the workspace."
          );
        }
      );
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }

  function toggleMute() {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }

  function handleExportAll() {
    const readyClips = clips.filter((c) => Boolean(c.renderedVideoUrl));
    if (readyClips.length === 0) {
      setActionError("No rendered MP4 clips are ready to export yet.");
      return;
    }
    setActionError(null);
    readyClips.forEach((clip, idx) => {
      if (!clip.renderedVideoUrl) return;
      const safeName = clip.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      setTimeout(() => {
        triggerBrowserDownload(
          clip.renderedVideoUrl!,
          `${safeName || `clip-${idx + 1}`}.mp4`
        );
      }, idx * 350);
    });
    setActionMessage(
      `Started downloading ${readyClips.length} MP4 clip${readyClips.length === 1 ? "" : "s"}.`
    );
  }

  async function handleRerenderAndDownload() {
    if (!activeClip) return;
    setActionError(null);
    setActionMessage(null);

    const sanitizedWords = draftWords
      .map((w) => ({
        word: w.word.trim(),
        start: w.start,
        end: w.end,
      }))
      .filter((w) => w.word.length > 0);

    if (sanitizedWords.length === 0) {
      setActionError("At least one caption word is required before rendering.");
      return;
    }

    setIsSubmittingRender(true);
    try {
      const res = await fetch(`/api/clips/${activeClip.id}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draftTitle.trim() || activeClip.title,
          startTime: draftStartTime,
          endTime: draftEndTime,
          captionStyle: draftStyle,
          transcriptWords: sanitizedWords,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to enqueue clip re-render");
      }

      setClips((prev) =>
        prev.map((c) =>
          c.id === activeClip.id
            ? {
                ...c,
                ...data.clip,
                renderedVideoUrl: c.renderedVideoUrl,
              }
            : c
        )
      );
      setIsDirtyDraft(false);
      setForceDraftOverlay(false);

      setActionMessage(
        "Re-render queued in BullMQ! FFmpeg is burning updated captions into 9:16 MP4..."
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to re-render clip"
      );
    } finally {
      setIsSubmittingRender(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-secondary/40">
        <header className="flex h-16 items-center justify-between border-b border-border bg-background px-6">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-9 w-36" />
        </header>
        <div className="mx-auto grid max-w-[1440px] gap-6 p-6 lg:grid-cols-[300px_1fr_360px]">
          <Skeleton className="h-[540px] rounded-xl" />
          <Skeleton className="h-[600px] rounded-xl" />
          <Skeleton className="h-[540px] rounded-xl" />
        </div>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
        <div className="max-w-md rounded-xl border border-border bg-card p-8 shadow-xs">
          <AlertCircle className="mx-auto h-10 w-10 text-destructive" />
          <h1 className="mt-4 text-lg font-semibold text-foreground">
            Unable to open Clip Workspace
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {error ?? "Project could not be found."}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Button asChild variant="outline">
              <Link href="/dashboard">
                <ArrowLeft className="h-4 w-4" />
                Back to Dashboard
              </Link>
            </Button>
            <Button type="button" onClick={() => void fetchWorkspace()}>
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-secondary/40 text-foreground">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-[1520px] items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Button asChild variant="ghost" size="sm" className="shrink-0">
              <Link href="/dashboard">
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Projects</span>
              </Link>
            </Button>
            <div className="h-5 w-px bg-border" />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-foreground sm:text-base">
                {project.title}
              </h1>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">
                  {formatDuration(project.durationSeconds)}
                </span>
                <span>•</span>
                <span>{clips.length} AI clips</span>
                {isActivelyProcessing && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1 font-medium text-primary">
                      <RefreshCw className="h-3 w-3 animate-spin" />
                      Syncing
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <Button
              type="button"
              onClick={handleExportAll}
              disabled={clips.every((c) => !c.renderedVideoUrl)}
            >
              <Download className="h-4 w-4" />
              Export All (MP4)
            </Button>
          </div>
        </div>
      </header>

      {/* Feedback Banner */}
      {(actionMessage || actionError) && (
        <div className="mx-auto mt-4 w-full max-w-[1520px] px-4 sm:px-6">
          {actionMessage && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                {actionMessage}
              </span>
              <button
                type="button"
                className="text-emerald-700 hover:underline"
                onClick={() => setActionMessage(null)}
              >
                Dismiss
              </button>
            </div>
          )}
          {actionError && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {actionError}
              </span>
              <button
                type="button"
                className="hover:underline"
                onClick={() => setActionError(null)}
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Workspace Empty / Active Processing State */}
      {clips.length === 0 ? (
        <main className="mx-auto flex w-full max-w-2xl flex-1 items-center justify-center p-6">
          <Card className="w-full bg-background text-center">
            <CardContent className="py-14">
              {project.status === "failed" ? (
                <>
                  <AlertCircle className="mx-auto h-10 w-10 text-destructive" />
                  <h2 className="mt-4 text-lg font-semibold">
                    Video Processing Failed
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {project.errorMessage ??
                      "An unexpected error occurred in the worker pipeline."}
                  </p>
                </>
              ) : (
                <>
                  <Loader2 className="mx-auto h-10 w-10 animate-spin text-primary" />
                  <h2 className="mt-4 text-lg font-semibold capitalize">
                    {project.status}... ({project.progress}%)
                  </h2>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Our BullMQ + AI pipeline is transcribing word timestamps and
                    detecting viral hooks. This page updates automatically every
                    3 seconds.
                  </p>
                </>
              )}
              <Button asChild variant="outline" className="mt-6">
                <Link href="/dashboard">Return to Dashboard</Link>
              </Button>
            </CardContent>
          </Card>
        </main>
      ) : (
        /* 3-Column Clip Workspace */
        <main className="mx-auto grid w-full max-w-[1520px] flex-1 gap-5 p-4 sm:p-6 lg:grid-cols-[310px_minmax(0,1fr)_380px]">
          {/* LEFT COLUMN: Scrollable AI-Detected Clip Cards */}
          <section className="flex flex-col rounded-xl border border-border bg-background lg:max-h-[calc(100vh-7rem)]">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">AI Viral Clips</h2>
              </div>
              <Badge variant="secondary">{clips.length}</Badge>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {clips.map((clip, idx) => {
                const isSelected = clip.id === activeClip?.id;
                const duration = Math.max(1, clip.endTime - clip.startTime);

                return (
                  <button
                    key={clip.id}
                    type="button"
                    onClick={() => setSelectedClipId(clip.id)}
                    className={cn(
                      "w-full rounded-xl border p-3.5 text-left transition-all",
                      isSelected
                        ? "border-primary bg-emerald-50/60 ring-1 ring-primary/30"
                        : "border-border bg-background hover:bg-secondary/60"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase text-muted-foreground">
                        Clip #{idx + 1}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
                        <Flame className="h-3 w-3 text-emerald-600" />
                        {clip.viralScore}
                      </span>
                    </div>

                    <p className="mt-1.5 line-clamp-2 text-sm font-semibold text-foreground">
                      {clip.title}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Clock className="h-3 w-3" />
                        {formatDuration(duration)}
                      </span>
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                        {getCaptionStyleLabel(clip.captionStyle)}
                      </span>
                    </div>

                    {clip.status === "rendering" && (
                      <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-primary">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Rendering MP4...
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* CENTER COLUMN: 9:16 Vertical Player + Live Captions + Trim Range */}
          <section className="flex flex-col items-center rounded-xl border border-border bg-background p-4 sm:p-6">
            {activeClip && (
              <div className="flex w-full max-w-md flex-col items-center space-y-5">
                {/* 9:16 Vertical Preview Player */}
                <div className="relative aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-lg">
                  {playerSrc ? (
                    <video
                      key={playerSrc}
                      ref={videoRef}
                      src={playerSrc}
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                      onLoadedMetadata={(e) => {
                        const el = e.currentTarget;
                        setActionError(null);
                        setVideoElementDuration(
                          Number.isFinite(el.duration) && el.duration > 0
                            ? el.duration
                            : clipDuration
                        );
                        if (!usingRenderedUrl) {
                          el.currentTime = draftStartTime;
                        }
                      }}
                      onError={() => {
                        setIsPlaying(false);
                        setActionError(
                          "Failed to load video stream from storage."
                        );
                      }}
                      onEnded={() => setIsPlaying(false)}
                      onClick={togglePlayPause}
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-slate-300">
                      <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                      <p className="mt-3 text-xs">
                        Video stream will appear once rendering completes.
                      </p>
                    </div>
                  )}

                  {/* Top Overlay Score & Style */}
                  <div className="absolute left-3 right-3 top-3 z-20 flex items-center justify-between gap-2">
                    <span className="pointer-events-none rounded-full bg-emerald-600/90 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                      Viral Score: {activeClip.viralScore}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {usingRenderedUrl && hasBurnedInCaptions && (
                        <button
                          type="button"
                          onClick={() => setForceDraftOverlay((v) => !v)}
                          className={cn(
                            "rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors",
                            forceDraftOverlay
                              ? "bg-emerald-600 text-white"
                              : "bg-black/60 text-slate-200 hover:bg-black/80"
                          )}
                          title="Toggle live draft caption overlay over burned-in MP4 captions"
                        >
                          {forceDraftOverlay ? "Hide Draft" : "Burned Captions"}
                        </button>
                      )}
                      <span className="pointer-events-none rounded-md bg-black/60 px-2 py-0.5 font-mono text-[11px] text-white">
                        9:16
                      </span>
                    </div>
                  </div>

                  {/* Live Word-by-Word Synchronized Caption Overlay */}
                  {showLiveCaptionOverlay && (
                    <CaptionOverlay
                      words={draftWords}
                      currentTimeSourceSeconds={currentSourceSeconds}
                      captionStyle={draftStyle}
                      className={
                        usingRenderedUrl && hasBurnedInCaptions
                          ? "rounded-lg bg-slate-950/90 py-1 shadow-xl"
                          : undefined
                      }
                    />
                  )}

                  {/* Bottom Player Controls */}
                  <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pb-3 pt-6">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(1, videoElementDuration)}
                      step={0.05}
                      value={Math.min(
                        videoCurrentTime,
                        Math.max(1, videoElementDuration)
                      )}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (videoRef.current) {
                          videoRef.current.currentTime = next;
                        }
                        setVideoCurrentTime(next);
                      }}
                      className="mb-2 h-1.5 w-full cursor-pointer accent-emerald-500"
                      aria-label="Seek video preview"
                    />
                    <div className="flex items-center justify-between text-white">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={togglePlayPause}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
                          aria-label={isPlaying ? "Pause" : "Play"}
                        >
                          {isPlaying ? (
                            <Pause className="h-4 w-4" />
                          ) : (
                            <Play className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={toggleMute}
                          className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
                          aria-label={isMuted ? "Unmute" : "Mute"}
                        >
                          {isMuted ? (
                            <VolumeX className="h-4 w-4" />
                          ) : (
                            <Volume2 className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                      <span className="font-mono text-xs text-slate-200">
                        {formatDuration(videoCurrentTime)} /{" "}
                        {formatDuration(clipDuration)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Trim Range Slider (startTime / endTime) */}
                <div className="w-full space-y-3 rounded-xl border border-border bg-secondary/50 p-4">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Scissors className="h-3.5 w-3.5 text-primary" />
                      Trim Segment Range
                    </span>
                    <Badge variant="emerald" className="font-mono">
                      Duration: {formatDuration(clipDuration)}
                    </Badge>
                  </div>

                  <Slider
                    min={0}
                    max={timelineMax}
                    step={0.5}
                    value={[draftStartTime, draftEndTime]}
                    onValueChange={([nextStart, nextEnd]) => {
                      if (nextEnd - nextStart >= 1) {
                        setIsDirtyDraft(true);
                        setDraftStartTime(Number(nextStart.toFixed(1)));
                        setDraftEndTime(Number(nextEnd.toFixed(1)));
                      }
                    }}
                  />

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="space-y-1">
                      <Label htmlFor="trim-start" className="text-xs">
                        Start (sec)
                      </Label>
                      <Input
                        id="trim-start"
                        type="number"
                        step={0.5}
                        min={0}
                        max={Math.max(0, draftEndTime - 1)}
                        value={draftStartTime}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (
                            Number.isFinite(val) &&
                            val >= 0 &&
                            val <= draftEndTime - 1
                          ) {
                            setIsDirtyDraft(true);
                            setDraftStartTime(val);
                          }
                        }}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="trim-end" className="text-xs">
                        End (sec)
                      </Label>
                      <Input
                        id="trim-end"
                        type="number"
                        step={0.5}
                        min={draftStartTime + 1}
                        max={timelineMax}
                        value={draftEndTime}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (
                            Number.isFinite(val) &&
                            val >= draftStartTime + 1 &&
                            val <= timelineMax
                          ) {
                            setIsDirtyDraft(true);
                            setDraftEndTime(val);
                          }
                        }}
                        className="h-8 font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* AI Viral Reason Card */}
                <div className="w-full rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs">
                  <p className="font-semibold text-emerald-900">
                    Why AI scored this {activeClip.viralScore}/100:
                  </p>
                  <p className="mt-1 leading-relaxed text-emerald-900/80">
                    {activeClip.viralReason}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* RIGHT COLUMN: Inspector Panel (Transcript & Captions + Style + Re-render) */}
          <aside className="flex flex-col justify-between rounded-xl border border-border bg-background lg:max-h-[calc(100vh-7rem)]">
            {activeClip && (
              <>
                <div className="flex-1 overflow-y-auto p-4">
                  <div className="mb-4 space-y-1.5">
                    <Label htmlFor="clip-title-input" className="text-xs">
                      Clip Title
                    </Label>
                    <Input
                      id="clip-title-input"
                      value={draftTitle}
                      onChange={(e) => {
                        setIsDirtyDraft(true);
                        setDraftTitle(e.target.value);
                      }}
                    />
                  </div>

                  <Tabs defaultValue="captions" className="w-full">
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="captions">
                        Transcript & Captions
                      </TabsTrigger>
                      <TabsTrigger value="style">Style</TabsTrigger>
                    </TabsList>

                    {/* Tab 1: Transcript & Captions Editor */}
                    <TabsContent value="captions" className="space-y-4">
                      <div className="space-y-1.5">
                        <Label htmlFor="bulk-caption-editor" className="text-xs">
                          Full Caption Text (Live Preview Sync)
                        </Label>
                        <Textarea
                          id="bulk-caption-editor"
                          rows={4}
                          value={bulkTranscriptText}
                          onChange={(e) =>
                            handleBulkTranscriptChange(e.target.value)
                          }
                          placeholder="Edit caption text here..."
                        />
                        <p className="text-[11px] text-muted-foreground">
                          Changes reflect live in the 9:16 preview player before
                          re-rendering.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs">
                            Word-Level Timestamps ({draftWords.length})
                          </Label>
                          <span className="text-[11px] text-muted-foreground">
                            Click time to seek
                          </span>
                        </div>

                        <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-secondary/40 p-2">
                          {draftWords.map((item, idx) => {
                            const isWordActive =
                              currentSourceSeconds >= item.start &&
                              currentSourceSeconds <= item.end + 0.08;

                            return (
                              <div
                                key={`${idx}-${item.start}`}
                                className={cn(
                                  "flex items-center gap-2 rounded-md border px-2 py-1.5",
                                  isWordActive
                                    ? "border-primary bg-emerald-50"
                                    : "border-border bg-background"
                                )}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleSeekToWord(item)}
                                  className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-primary"
                                >
                                  {item.start.toFixed(1)}s
                                </button>
                                <input
                                  type="text"
                                  value={item.word}
                                  onChange={(e) =>
                                    handleWordTextEdit(idx, e.target.value)
                                  }
                                  className="min-w-0 flex-1 bg-transparent text-xs font-medium text-foreground focus:outline-none"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </TabsContent>

                    {/* Tab 2: Style Preset Switcher */}
                    <TabsContent value="style" className="space-y-3">
                      <p className="text-xs text-muted-foreground">
                        Choose how burn-in `.ASS` subtitles render in the final
                        9:16 export.
                      </p>

                      {CAPTION_STYLE_OPTIONS.map((option) => {
                        const selected = draftStyle === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => {
                              setIsDirtyDraft(true);
                              setDraftStyle(option.id);
                            }}
                            className={cn(
                              "w-full rounded-xl border p-3.5 text-left transition-all",
                              selected
                                ? "border-primary bg-emerald-50/60 ring-1 ring-primary/25"
                                : "border-border bg-background hover:bg-secondary/60"
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-semibold text-foreground">
                                {option.label}
                              </span>
                              {selected && (
                                <Check className="h-4 w-4 text-primary" />
                              )}
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {option.description}
                            </p>

                            {/* Mini Style Swatch */}
                            <div className="mt-3 flex items-center justify-center rounded-lg bg-slate-900 px-3 py-2">
                              <div
                                className={cn(
                                  "inline-flex gap-1.5 px-2 py-0.5 text-xs",
                                  option.id === "minimal_box" &&
                                    "rounded bg-slate-800/90"
                                )}
                              >
                                {option.sampleWords.map((w, i) => (
                                  <span
                                    key={w}
                                    className={cn(
                                      option.id === "hormozi_green" &&
                                        "font-black",
                                      option.id === "clean_white" &&
                                        "font-semibold",
                                      option.id === "minimal_box" &&
                                        "font-bold",
                                      i === 1
                                        ? option.id === "clean_white"
                                          ? "text-white"
                                          : "text-emerald-400"
                                        : "text-slate-200"
                                    )}
                                  >
                                    {w}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </TabsContent>
                  </Tabs>
                </div>

                {/* Inspector Footer: Re-render & Download MP4 */}
                <div className="space-y-2.5 border-t border-border bg-secondary/40 p-4">
                  <Button
                    type="button"
                    className="w-full"
                    disabled={
                      isSubmittingRender || activeClip.status === "rendering"
                    }
                    onClick={() => void handleRerenderAndDownload()}
                  >
                    {isSubmittingRender || activeClip.status === "rendering" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Wand2 className="h-4 w-4" />
                    )}
                    {activeClip.status === "rendering"
                      ? "Rendering MP4..."
                      : "Re-render & Download MP4"}
                  </Button>

                  {activeClip.renderedVideoUrl && (
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full"
                      onClick={() =>
                        triggerBrowserDownload(
                          activeClip.renderedVideoUrl!,
                          `${draftTitle
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")}.mp4`
                        )
                      }
                    >
                      <Download className="h-4 w-4 text-primary" />
                      Download Current MP4
                    </Button>
                  )}
                </div>
              </>
            )}
          </aside>
        </main>
      )}
    </div>
  );
}
