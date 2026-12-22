import { useState } from "react";
import {
  Download as DownloadIcon,
  HardDrive,
  Check,
  Loader2,
  AlertCircle,
  Boxes,
  Tag,
  RefreshCw,
  X,
  FolderOpen,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Stat } from "@/components/Stat";
import { formatSpeed, formatEta, formatBytes } from "@/lib/format";
import { formatUserError } from "@/lib/errors";
import type { DownloadState } from "@/hooks/useDownloads";
import { isSameFolder, type InstalledMod } from "@/hooks/useInstalled";
import {
  type Mod,
  isExtractedZipMod,
  isMinecraftPack,
  loaderLabel,
} from "@/data/catalog";
import { OpenFolder } from "../../wailsjs/go/main/App";

export function deriveModCardFlags(
  mod: Mod,
  state: DownloadState | undefined,
  installed: InstalledMod | undefined,
  folder: string | undefined,
) {
  const status = state?.status ?? "idle";
  const downloading = status === "downloading";
  const extracting = status === "extracting";
  const folderSet = Boolean(folder);
  const matchesFolder = !state?.folder || isSameFolder(state.folder, folder);
  const sessionDone = status === "done" && matchesFolder;
  const error = status === "error" && matchesFolder;
  const busy = downloading || extracting;
  const isInstalled = Boolean(installed) || sessionDone;
  const updateAvailable =
    Boolean(installed) &&
    Boolean(mod.version) &&
    installed!.version !== mod.version &&
    !sessionDone;
  return {
    downloading,
    extracting,
    folderSet,
    sessionDone,
    error,
    busy,
    isInstalled,
    updateAvailable,
  };
}

export function getModCardActionLabel({
  downloading,
  extracting,
  updateAvailable,
  isInstalled,
  error,
  missingRequires,
}: {
  downloading: boolean;
  extracting: boolean;
  updateAvailable: boolean;
  isInstalled: boolean;
  error: boolean;
  missingRequires: string[];
}): string {
  if (downloading) return "Downloading…";
  if (extracting) return "Installing…";
  if (missingRequires.length > 0 && !isInstalled) {
    return `Install (+ ${missingRequires.join(", ")})`;
  }
  if (updateAvailable) {
    return missingRequires.length > 0
      ? `Update (+ ${missingRequires.join(", ")})`
      : "Update";
  }
  if (isInstalled) return "Reinstall";
  if (error) return "Retry";
  return "Install";
}

export function ModCard({
  mod,
  state,
  installed,
  folder,
  folderMissingFile,
  missingRequires = [],
  onInstall,
  onCancel,
}: {
  mod: Mod;
  state?: DownloadState;
  installed?: InstalledMod;
  folder?: string;
  folderMissingFile?: string;
  missingRequires?: string[];
  onInstall: () => void;
  onCancel?: () => void;
}) {
  const [descExpanded, setDescExpanded] = useState(false);

  const {
    downloading,
    extracting,
    folderSet,
    sessionDone,
    error,
    busy,
    isInstalled,
    updateAvailable,
  } = deriveModCardFlags(mod, state, installed, folder);
  const isPack = isMinecraftPack(mod);
  const isExtractedZip = isExtractedZipMod(mod);
  const canExpandDesc = mod.description.length > 120;
  const friendlyError = error
    ? formatUserError(state?.error ?? "Download failed")
    : null;
  const openTarget = state?.installPath || folder;
  const actionLabel = getModCardActionLabel({
    downloading,
    extracting,
    updateAvailable,
    isInstalled,
    error,
    missingRequires,
  });

  return (
    <Card className="flex flex-col hover:ring-brand/40 transition-all">
      <CardHeader>
        <CardTitle className="text-base">{mod.name}</CardTitle>
        {mod.description && (
          <div>
            <CardDescription
              className={descExpanded ? undefined : "line-clamp-3"}
            >
              {mod.description}
            </CardDescription>
            {canExpandDesc && (
              <button
                type="button"
                aria-expanded={descExpanded}
                onClick={() => setDescExpanded((v) => !v)}
                className="mt-1 inline-flex items-center rounded-sm text-xs font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand"
              >
                {descExpanded ? "Show less" : "Show more"}
              </button>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="flex-1 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-xs text-muted-foreground mr-0.5">
            <HardDrive className="size-3.5" />
            {mod.size > 0 ? formatBytes(mod.size) : "Unknown size"}
          </span>
          {mod.version && (
            <Badge>
              <Tag className="size-3" />v{mod.version}
            </Badge>
          )}
          {isPack && <Badge>{loaderLabel(mod)}</Badge>}
          {mod.minecraft && (
            <Badge>
              <Boxes className="size-3" />
              {mod.minecraft}
            </Badge>
          )}
          {updateAvailable && !busy && (
            <Badge tone="warning">
              <RefreshCw className="size-3" />
              Update
            </Badge>
          )}
          {isInstalled && !updateAvailable && !busy && (
            <Badge tone="success">
              <Check className="size-3" />
              Installed
            </Badge>
          )}
        </div>

        {downloading && (
          <div className="space-y-2.5">
            <Progress
              value={state?.percent ?? 0}
              aria-label={`Downloading ${mod.name}`}
              className="h-1.5"
            />
            <div className="grid grid-cols-3 gap-2">
              <Stat
                label="Progress"
                value={`${(state?.percent ?? 0).toFixed(0)}%`}
                valueClassName="text-brand"
              />
              <Stat label="Speed" value={formatSpeed(state?.speedBps ?? 0)} />
              <Stat label="ETA" value={formatEta(state?.etaSeconds ?? 0)} />
            </div>
            {(state?.total ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatBytes(state?.downloaded ?? 0)} of{" "}
                {formatBytes(state?.total ?? 0)}
              </p>
            )}
          </div>
        )}

        {extracting && (
          <div className="space-y-2">
            <Progress
              value={state?.percent ?? 0}
              aria-label={`Installing ${mod.name}`}
              className="h-1.5"
            />
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-brand"
            >
              <Loader2 className="size-3.5 animate-spin" />
              {state?.message ??
                (isPack ? "Installing instance…" : "Extracting…")}
            </p>
          </div>
        )}

        {sessionDone && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2 rounded-lg bg-success/15 px-2.5 py-1.5 text-xs text-success"
          >
            <span className="flex items-center gap-1.5 font-medium">
              <Check className="size-3.5 shrink-0" />
              {isPack
                ? "Ready in PrismLauncher"
                : isExtractedZip
                  ? "Mod installed"
                  : "Download complete"}
            </span>
            {openTarget && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-success hover:bg-success/15 hover:text-success"
                onClick={() => {
                  OpenFolder(openTarget).catch((e) =>
                    console.error("open folder failed", e),
                  );
                }}
              >
                <FolderOpen className="size-3.5" />
                Open folder
              </Button>
            )}
          </div>
        )}

        {updateAvailable && (
          <p className="text-xs text-muted-foreground">
            Installed v{installed!.version || "?"} — v{mod.version} available.
          </p>
        )}

        {friendlyError && (
          <div role="alert" className="space-y-1 text-xs text-destructive">
            <p className="flex items-start gap-1.5 select-text cursor-text">
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>{friendlyError.summary}</span>
            </p>
            {friendlyError.detail && (
              <details className="pl-5">
                <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
                  Technical details
                </summary>
                <p className="mt-1 break-all font-mono text-xs text-muted-foreground select-text cursor-text">
                  {friendlyError.detail}
                </p>
              </details>
            )}
          </div>
        )}

        {!folderSet && !busy && (
          <p className="text-xs text-warning">
            Choose a folder for this game above.
          </p>
        )}

        {folderSet && folderMissingFile && !busy && (
          <p className="text-xs text-warning">
            Pick the folder containing {folderMissingFile} above.
          </p>
        )}

        {missingRequires.length > 0 &&
          !busy &&
          folderSet &&
          !folderMissingFile && (
            <p className="text-xs text-muted-foreground">
              Installs required {missingRequires.join(", ")} first.
            </p>
          )}
      </CardContent>

      <CardFooter className={downloading && onCancel ? "gap-2" : undefined}>
        {downloading && onCancel ? (
          <>
            <Button className="flex-1" size="default" disabled variant="brand">
              <Loader2 className="size-4 animate-spin" />
              Downloading…
            </Button>
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={onCancel}
            >
              <X className="size-4" />
              Cancel
            </Button>
          </>
        ) : (
          <Button
            className="w-full"
            size="default"
            disabled={busy || !folderSet || Boolean(folderMissingFile)}
            variant={isInstalled && !updateAvailable ? "outline" : "brand"}
            onClick={onInstall}
          >
            {downloading || extracting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : updateAvailable || isInstalled ? (
              <RefreshCw className="size-4" />
            ) : (
              <DownloadIcon className="size-4" />
            )}
            <span className="truncate">{actionLabel}</span>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
