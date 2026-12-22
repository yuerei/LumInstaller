import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

export function NavCard({
  title,
  description,
  icon,
  onClick,
}: {
  title: string;
  description: ReactNode;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer items-center gap-3.5 rounded-xl bg-card p-4 text-left text-sm text-card-foreground ring-1 ring-foreground/10 transition-all outline-none hover:bg-accent/30 hover:ring-brand/40 focus-visible:ring-2 focus-visible:ring-brand"
    >
      <span
        aria-hidden="true"
        className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-brand/15 text-brand"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold leading-snug">
          {title}
        </span>
        <span className="mt-1 line-clamp-2 block text-xs leading-relaxed text-muted-foreground">
          {description}
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4.5 shrink-0 text-muted-foreground transition-all group-hover:translate-x-0.5 group-hover:text-brand"
      />
    </button>
  );
}
