"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

interface TrySampleButtonProps {
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  onSeeded?: (projectId: string) => void;
}

export function TrySampleButton({
  label = "Try Instant Sample Project",
  variant = "outline",
  size = "default",
  className,
  onSeeded,
}: TrySampleButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSeedSample() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/projects/seed-sample", {
        method: "POST",
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to create sample project");
      }

      if (onSeeded) {
        onSeeded(data.project.id);
      } else {
        router.push(`/dashboard/projects/${data.project.id}`);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not seed sample project"
      );
      setLoading(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start">
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        onClick={handleSeedSample}
        disabled={loading}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Sparkles className="h-4 w-4 text-primary" />
        )}
        {loading ? "Preparing Sample..." : label}
      </Button>
      {error && <p className="mt-1.5 text-xs text-destructive">{error}</p>}
    </div>
  );
}
