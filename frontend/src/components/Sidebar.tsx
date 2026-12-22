import type { ReactNode } from "react";
import { Settings, Package, Wrench, Loader2 } from "lucide-react";
import { Progress } from "@/components/ui/progress";

export type Tab = "catalog" | "patch" | "settings";

export interface ActiveDownload {
  modId: string;
  name: string;
  game: string;
  status: "downloading" | "extracting";
  percent: number;
}

function LumMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 2v1.5" />
      <path d="M7 3.5h6l2.5 3.5v6.5L10 17.5l-5.5-4V7L7 3.5Z" />
      <path d="M10 7.5 12 10.25 10 13 8 10.25 10 7.5Z" />
    </svg>
  );
}

function NavItem({
  icon,
  label,
  active,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand ${
        active
          ? "bg-brand/15 text-brand"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-3 pb-1.5 pt-3 font-mono text-[11px] font-medium uppercase tracking-widest text-muted-foreground first:pt-1">
      {children}
    </div>
  );
}

export function Sidebar({
  active,
  version,
  onNavigate,
  activeDownloads,
  onOpenGame,
  updateSlot,
}: {
  active: Tab;
  version: string;
  onNavigate: (tab: Tab) => void;
  activeDownloads?: ActiveDownload[];
  onOpenGame?: (game: string) => void;
  updateSlot?: ReactNode;
}) {
  const primaryDownload = activeDownloads?.[0];
  const extraDownloads =
    activeDownloads && activeDownloads.length > 1
      ? activeDownloads.length - 1
      : 0;

  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-border bg-sidebar">
      <div className="flex h-[77px] shrink-0 items-center border-b border-border px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand/15 text-brand">
            <LumMark />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-bold leading-none tracking-tight text-foreground">
              LumInstaller
            </h1>
            <p className="mt-1 text-xs leading-none text-muted-foreground">
              Mod &amp; patch installer
            </p>
          </div>
        </div>
      </div>

      <nav aria-label="Main navigation" className="flex-1 space-y-1 p-3">
        <SectionLabel>Library</SectionLabel>
        <NavItem
          icon={<Package className="size-4" />}
          label="Catalog"
          active={active === "catalog"}
          onClick={() => onNavigate("catalog")}
        />
        <NavItem
          icon={<Wrench className="size-4" />}
          label="Patch"
          active={active === "patch"}
          onClick={() => onNavigate("patch")}
        />
        <SectionLabel>Configure</SectionLabel>
        <NavItem
          icon={<Settings className="size-4" />}
          label="Settings"
          active={active === "settings"}
          onClick={() => onNavigate("settings")}
        />
      </nav>

      {(primaryDownload || updateSlot) && (
        <div className="space-y-2 px-3 pb-3">
          {primaryDownload && (
            <button
              type="button"
              onClick={() => onOpenGame?.(primaryDownload.game)}
              className="block w-full cursor-pointer rounded-lg border border-border bg-card/80 p-2.5 text-left transition-colors outline-none hover:border-brand/40 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-brand"
            >
              <span className="flex items-center gap-1.5">
                <Loader2
                  aria-hidden="true"
                  className="size-3.5 shrink-0 animate-spin text-brand"
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
                  {primaryDownload.name}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                  {primaryDownload.status === "extracting" &&
                  primaryDownload.percent === 0
                    ? "…"
                    : `${Math.round(primaryDownload.percent)}%`}
                </span>
              </span>
              <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">
                  {primaryDownload.status === "extracting"
                    ? `Extracting · ${primaryDownload.game}`
                    : primaryDownload.game}
                </span>
                {extraDownloads > 0 && (
                  <span className="shrink-0 font-mono tabular-nums">
                    +{extraDownloads}
                  </span>
                )}
              </span>
              <Progress
                value={primaryDownload.percent}
                aria-label={`${primaryDownload.name} ${primaryDownload.status}`}
                className="mt-2 h-1"
              />
            </button>
          )}
          {updateSlot}
        </div>
      )}

      <div className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
        <span className="select-text cursor-text font-mono tabular-nums">
          {version ? `v${version}` : "\u00A0"}
        </span>
      </div>
    </aside>
  );
}
