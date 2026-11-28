"use client";

import { useState } from "react";
import { FileVideo, Link2, Loader2, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface UploadVideoModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableCredits: number;
  onCreated: () => Promise<void> | void;
}

function readVideoMetadata(file: File): Promise<{
  durationSeconds: number;
  width: number;
  height: number;
}> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";

    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      video.remove();
    };

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration)
        ? Math.max(1, Math.round(video.duration))
        : 60;
      const width = video.videoWidth || 1920;
      const height = video.videoHeight || 1080;
      cleanup();
      resolve({ durationSeconds: duration, width, height });
    };

    video.onerror = () => {
      cleanup();
      resolve({ durationSeconds: 60, width: 1920, height: 1080 });
    };

    video.src = objectUrl;
  });
}

function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", file.type || "video/mp4");

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const pct = Math.round((event.loaded / event.total) * 100);
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`R2 upload failed with HTTP ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      reject(
        new Error(
          "Network error uploading to Cloudflare R2 (check R2 CORS policy and credentials)."
        )
      );
    };

    xhr.send(file);
  });
}

export function UploadVideoModal({
  open,
  onOpenChange,
  availableCredits,
  onCreated,
}: UploadVideoModalProps) {
  const [tab, setTab] = useState<"upload" | "youtube">("upload");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number | null>(null);
  const [isVerticalSource, setIsVerticalSource] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [youtubeMinutes, setYoutubeMinutes] = useState("3");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function resetForm() {
    setTitle("");
    setFile(null);
    setDetectedDuration(null);
    setIsVerticalSource(false);
    setYoutubeUrl("");
    setYoutubeMinutes("3");
    setUploadProgress(0);
    setStatusMessage(null);
    setError(null);
  }

  async function handleFileSelect(selected: File | null) {
    setError(null);
    setFile(selected);
    setUploadProgress(0);

    if (!selected) {
      setDetectedDuration(null);
      setIsVerticalSource(false);
      return;
    }

    if (!title.trim()) {
      const baseName = selected.name.replace(/\.[^/.]+$/, "");
      setTitle(baseName);
    }

    const meta = await readVideoMetadata(selected);
    setDetectedDuration(meta.durationSeconds);
    setIsVerticalSource(meta.height > meta.width);
  }

  const estimatedMinutes =
    tab === "upload"
      ? Math.max(1, Math.ceil((detectedDuration ?? 60) / 60))
      : Math.max(1, Number.parseInt(youtubeMinutes, 10) || 1);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("Please enter a project title.");
      return;
    }

    if (tab === "upload" && !file) {
      setError("Please select an MP4, MOV, or WebM video file.");
      return;
    }

    if (tab === "youtube" && !youtubeUrl.trim()) {
      setError("Please paste a valid YouTube URL.");
      return;
    }

    setSubmitting(true);
    try {
      let sourceVideoKey: string | undefined;
      let durationSeconds = estimatedMinutes * 60;

      if (tab === "upload" && file) {
        durationSeconds = detectedDuration ?? 60;
        setStatusMessage("Requesting Cloudflare R2 upload URL...");

        const presignRes = await fetch("/api/upload/presigned", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename: file.name,
            contentType: file.type || "video/mp4",
            fileSize: file.size,
          }),
        });

        const presignData = await presignRes.json();
        if (!presignRes.ok) {
          throw new Error(presignData.error || "Failed to initiate R2 upload");
        }

        setStatusMessage("Uploading video directly to Cloudflare R2...");
        await uploadFileWithProgress(
          presignData.uploadUrl,
          file,
          setUploadProgress
        );
        sourceVideoKey = presignData.objectKey;
      }

      setStatusMessage("Creating project & dispatching BullMQ worker job...");
      const createRes = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: trimmedTitle,
          ...(sourceVideoKey ? { sourceVideoKey } : {}),
          ...(tab === "youtube" ? { youtubeUrl: youtubeUrl.trim() } : {}),
          durationSeconds,
        }),
      });

      const createData = await createRes.json();
      if (!createRes.ok) {
        throw new Error(createData.error || "Failed to enqueue video project");
      }

      await onCreated();
      resetForm();
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to submit video project"
      );
    } finally {
      setSubmitting(false);
      setStatusMessage(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) {
          if (!next) resetForm();
          onOpenChange(next);
        }
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New Video Project</DialogTitle>
          <DialogDescription>
            Upload a long-form video to Cloudflare R2 or paste a YouTube URL to
            generate viral 9:16 clips automatically.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="project-title">Project Title</Label>
            <Input
              id="project-title"
              placeholder="e.g. Q4 Product Keynote — Founder Deep Dive"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={submitting}
            />
          </div>

          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value as "upload" | "youtube");
              setError(null);
            }}
          >
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="upload" disabled={submitting}>
                <UploadCloud className="mr-2 h-4 w-4" />
                Direct MP4 Upload
              </TabsTrigger>
              <TabsTrigger value="youtube" disabled={submitting}>
                <Link2 className="mr-2 h-4 w-4" />
                YouTube URL
              </TabsTrigger>
            </TabsList>

            <TabsContent value="upload" className="space-y-3">
              <label
                htmlFor="video-file-input"
                className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-secondary/50 px-6 py-8 text-center transition-colors hover:border-primary/60 hover:bg-emerald-50/30"
              >
                <FileVideo className="h-8 w-8 text-primary" />
                <p className="mt-2 text-sm font-medium text-foreground">
                  {file ? file.name : "Click to select MP4, MOV, or WebM video"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {file
                    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB${
                        detectedDuration
                          ? ` • ${Math.floor(detectedDuration / 60)}m ${
                              detectedDuration % 60
                            }s`
                          : ""
                      }`
                    : "Direct presigned Cloudflare R2 upload up to 2 GB"}
                </p>
                <input
                  id="video-file-input"
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
                  className="hidden"
                  disabled={submitting}
                  onChange={(e) =>
                    void handleFileSelect(e.target.files?.[0] ?? null)
                  }
                />
              </label>

              {isVerticalSource && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  This video is already vertical (9:16). Make sure it does not
                  already have burned-in subtitles, or ClipForge will burn a
                  second caption layer on top of them.
                </div>
              )}

              {(submitting || uploadProgress > 0) && (
                <div className="space-y-1.5 rounded-lg border border-border bg-secondary/40 p-3">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span className="text-foreground">
                      {statusMessage ?? "Upload Progress"}
                    </span>
                    <span className="font-mono text-primary">
                      {uploadProgress}%
                    </span>
                  </div>
                  <Progress value={uploadProgress} />
                </div>
              )}
            </TabsContent>

            <TabsContent value="youtube" className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="youtube-url">YouTube Video URL</Label>
                <Input
                  id="youtube-url"
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  disabled={submitting}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="youtube-minutes">
                  Estimated Duration (minutes)
                </Label>
                <Input
                  id="youtube-minutes"
                  type="number"
                  min={1}
                  max={240}
                  value={youtubeMinutes}
                  onChange={(e) => setYoutubeMinutes(e.target.value)}
                  disabled={submitting}
                />
              </div>
            </TabsContent>
          </Tabs>

          <div className="flex items-center justify-between rounded-lg border border-border bg-secondary/50 px-3.5 py-2.5 text-xs">
            <span className="text-muted-foreground">
              Estimated credit cost:{" "}
              <strong className="text-foreground">
                {estimatedMinutes} min
              </strong>
            </span>
            <span className="font-medium text-emerald-700">
              Available: {availableCredits} min
            </span>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting ? "Processing..." : "Start AI Clipping"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
