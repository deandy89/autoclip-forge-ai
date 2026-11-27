import Link from "next/link";
import { Scissors } from "lucide-react";
import { cn } from "@/lib/utils";

interface BrandLogoProps {
  href?: string;
  className?: string;
  compact?: boolean;
}

export function BrandLogo({
  href = "/",
  className,
  compact = false,
}: BrandLogoProps) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-2.5 font-semibold tracking-tight text-foreground",
        className
      )}
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
        <Scissors className="h-4 w-4" />
      </span>
      {!compact && (
        <span className="text-base font-bold tracking-tight">
          ClipForge <span className="text-primary">AI</span>
        </span>
      )}
    </Link>
  );
}
