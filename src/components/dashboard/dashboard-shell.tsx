"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Clock,
  CreditCard,
  FolderKanban,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface DashboardShellProps {
  creditMinutes: number | null;
  userName?: string | null;
  userEmail?: string | null;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  {
    label: "Dashboard",
    href: "/dashboard",
    icon: LayoutDashboard,
    match: (pathname: string) => pathname === "/dashboard",
  },
  {
    label: "Projects",
    href: "/dashboard#projects",
    icon: FolderKanban,
    match: (pathname: string) => pathname.startsWith("/dashboard/projects"),
  },
  {
    label: "Credits & Billing",
    href: "/dashboard/billing",
    icon: CreditCard,
    match: (pathname: string) => pathname.startsWith("/dashboard/billing"),
  },
  {
    label: "Settings",
    href: "/dashboard/settings",
    icon: Settings,
    match: (pathname: string) => pathname.startsWith("/dashboard/settings"),
  },
];

export function DashboardShell({
  creditMinutes,
  userName,
  userEmail,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();

  return (
    <div className="min-h-screen bg-secondary/40 text-foreground lg:flex">
      {/* Left Sidebar (Desktop) */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-border bg-background lg:flex">
        <div>
          <div className="flex h-16 items-center border-b border-border px-5">
            <BrandLogo href="/" />
          </div>

          <nav className="space-y-1 p-3">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = item.match(pathname);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-emerald-50 text-emerald-800"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4",
                      isActive ? "text-primary" : "text-muted-foreground"
                    )}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Credit Balance Card + User Profile */}
        <div className="space-y-3 border-t border-border p-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-900">
                Available Credits
              </span>
              <Badge variant="emerald" className="font-mono">
                <Clock className="mr-1 h-3 w-3" />
                {creditMinutes === null ? "--" : `${creditMinutes}m`}
              </Badge>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-emerald-800/80">
              1 credit minute = 1 minute of long-form AI clipping.
            </p>
            <Link
              href="/dashboard/billing"
              className="mt-2.5 inline-block text-xs font-semibold text-primary hover:underline"
            >
              Add credit minutes →
            </Link>
          </div>

          <div className="px-1">
            <p className="truncate text-sm font-medium text-foreground">
              {userName ?? "Demo Creator"}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {userEmail ?? "creator@clipforge.ai"}
            </p>
          </div>
        </div>
      </aside>

      {/* Mobile Top Nav */}
      <div className="border-b border-border bg-background lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <BrandLogo href="/" />
          <Badge variant="emerald" className="font-mono">
            <Clock className="mr-1 h-3 w-3" />
            {creditMinutes === null ? "--" : `${creditMinutes}m credits`}
          </Badge>
        </div>
        <nav className="flex gap-1 overflow-x-auto border-t border-border px-3 py-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.match(pathname);
            return (
              <Link
                key={item.label}
                href={item.href}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium",
                  isActive
                    ? "bg-emerald-50 text-emerald-800"
                    : "text-muted-foreground hover:bg-secondary"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Main Content Area */}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
