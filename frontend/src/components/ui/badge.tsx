import type { ReactNode } from "react";
import { cn } from "cn";

export type BadgeTone = "muted" | "brand" | "success" | "warning";

const TONE_STYLES: Record<BadgeTone, string> = {
  muted: "bg-muted text-muted-foreground",
  brand: "bg-brand/15 text-brand",
  success: "bg-success/15 text-success",
  warning: "bg-warning/15 text-warning",
};

/**
 * Small metadata pill with restrained semantic tones.
 */
export function Badge({
  children,
  tone = "muted",
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] leading-4 font-medium",
        TONE_STYLES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
