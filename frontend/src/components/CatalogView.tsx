import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Gamepad2,
  Blocks,
  Crosshair,
  Package,
  ChevronLeft,
  AlertCircle,
  Loader2,
  RefreshCw,
  Folder,
  FolderOpen,
  CheckCircle2,
  WifiOff,
} from "lucide-react";
import { NavCard } from "@/components/NavCard";
import { ModCard } from "@/components/ModCard";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { formatUserError } from "@/lib/errors";
import type { DownloadState } from "@/hooks/useDownloads";
import {
  getMissingRequires,
  isInstalledInFolder,
  isSameFolder,
  type InstalledMod,
} from "@/hooks/useInstalled";
import { type Catalog, type Mod, isMinecraftPack } from "@/data/catalog";
import {
  ChooseFolder,
  InstanceExists,
  IsPrismLauncherInstalled,
  VerifyGameFile,
} from "../../wailsjs/go/main/App";

function getGameIcon(game: string) {
  const key = game.toLowerCase();
  if (key === "minecraft") return <Blocks className="size-6" />;
  if (key === "gtfo") return <Crosshair className="size-6" />;
  return <Gamepad2 className="size-6" />;
}

function getGameCountLabel(mods: Mod[]): string {
  const isPacks = mods.length > 0 && mods.every(isMinecraftPack);
  const noun = isPacks
    ? mods.length === 1
      ? "modpack"
      : "modpacks"
    : mods.length === 1
      ? "mod"
      : "mods";
  return `${mods.length} ${noun}`;
}

/**
 * Resolves all missing prerequisite Mod objects for `mod` (recursively) in
 * catalog order (ensuring dependencies appear before dependents). Returns
 * `null` if a required ID is not present in the catalog.
 */
function resolveMissingPrereqMods(
  mod: Mod,
  allMods: Mod[],
  modsById: Record<string, Mod>,
  folder: string | undefined,
  installed: Record<string, InstalledMod>,
  downloads: Record<string, DownloadState>,
): Mod[] | null {
  if (!mod.requires?.length) return [];

  const visiting = new Set<string>([mod.id]);
  const ordered: Mod[] = [];
  const added = new Set<string>();

  const isPresent = (depId: string) => {
    const installedHere = isInstalledInFolder(installed[depId]?.path, folder);
    const dl = downloads[depId];
    const sessionDoneHere =
      dl?.status === "done" && isSameFolder(dl.folder, folder);
    return installedHere || sessionDoneHere;
  };

  const catalogIndex = new Map<string, number>();
  allMods.forEach((m, idx) => catalogIndex.set(m.id, idx));

  const visit = (depId: string): boolean => {
    if (isPresent(depId) || added.has(depId)) return true;
    if (visiting.has(depId)) return true; // Cycle guard
    const depMod = modsById[depId];
    if (!depMod) return false;

    visiting.add(depId);
    if (depMod.requires?.length) {
      const sortedSub = [...depMod.requires].sort(
        (a, b) =>
          (catalogIndex.get(a) ?? Number.MAX_SAFE_INTEGER) -
          (catalogIndex.get(b) ?? Number.MAX_SAFE_INTEGER),
      );
      for (const subId of sortedSub) {
        if (!visit(subId)) return false;
      }
    }
    visiting.delete(depId);
    if (!added.has(depId)) {
      added.add(depId);
      ordered.push(depMod);
    }
    return true;
  };

  const topDeps = [...mod.requires].sort(
    (a, b) =>
      (catalogIndex.get(a) ?? Number.MAX_SAFE_INTEGER) -
      (catalogIndex.get(b) ?? Number.MAX_SAFE_INTEGER),
  );
  for (const depId of topDeps) {
    if (!visit(depId)) return null;
  }

  return ordered;
}

export function CatalogView({
  catalog,
  status,
  error,
  catalogSource,
  onReload,
  selectedGame,
  onSelectGame,
  folders,
  defaults,
  requiredFiles,
  onSetFolder,
  downloads,
  onStartDownload,
  onCancelDownload,
  installed,
  onMarkInstalled,
  onOpenMinecraftPatch,
}: {
  catalog: Catalog;
  status: "loading" | "ready" | "error";
  error: string | null;
  catalogSource: "remote" | "cache" | null;
  onReload: () => void;
  selectedGame: string | null;
  onSelectGame: (game: string | null) => void;
  folders: Record<string, string>;
  defaults: Record<string, string>;
  requiredFiles: Record<string, string>;
  onSetFolder: (game: string, path: string) => void;
  downloads: Record<string, DownloadState>;
  onStartDownload: (
    mod: Mod,
    destFolder: string,
    onInstalled?: (rec: InstalledMod) => void,
  ) => Promise<boolean>;
  onCancelDownload: (modId: string) => Promise<void>;
  installed: Record<string, InstalledMod>;
  onMarkInstalled: (rec: InstalledMod) => void;
  onOpenMinecraftPatch: () => void;
}) {
  const [confirmMod, setConfirmMod] = useState<Mod | null>(null);
  const [folderCheck, setFolderCheck] = useState<
    "idle" | "checking" | "ok" | "missing"
  >("idle");
  const [prismInstalled, setPrismInstalled] = useState<boolean | null>(null);
  const inFlightCheckRef = useRef<Set<string>>(new Set());

  const grouped = useMemo(() => {
    const groups: Record<string, Mod[]> = {};
    for (const mod of catalog.mods) (groups[mod.game] ??= []).push(mod);
    return groups;
  }, [catalog]);

  const modsById = useMemo(() => {
    const map: Record<string, Mod> = {};
    for (const mod of catalog.mods) map[mod.id] = mod;
    return map;
  }, [catalog]);

  const activeFolder = selectedGame ? folders[selectedGame] : undefined;
  const activeDefault = selectedGame ? defaults[selectedGame] : undefined;
  const activeReqFile = selectedGame ? requiredFiles[selectedGame] : undefined;

  useEffect(() => {
    if (!selectedGame || !activeFolder || !activeReqFile) {
      setFolderCheck("idle");
      return;
    }
    let cancelled = false;
    setFolderCheck("checking");
    VerifyGameFile(activeFolder, activeReqFile)
      .then(() => {
        if (!cancelled) setFolderCheck("ok");
      })
      .catch(() => {
        if (!cancelled) setFolderCheck("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGame, activeFolder, activeReqFile]);

  useEffect(() => {
    if (selectedGame?.toLowerCase() !== "minecraft") {
      setPrismInstalled(null);
      return;
    }
    let cancelled = false;
    IsPrismLauncherInstalled()
      .then((ok) => {
        if (!cancelled) setPrismInstalled(ok);
      })
      .catch(() => {
        if (!cancelled) setPrismInstalled(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGame]);

  const handleChooseFolder = useCallback(async () => {
    if (!selectedGame) return;
    try {
      const chosen = await ChooseFolder();
      if (chosen) {
        onSetFolder(selectedGame, chosen);
      }
    } catch (e) {
      console.error("choose folder failed", e);
    }
  }, [selectedGame, onSetFolder]);

  const runInstall = useCallback(
    async (mod: Mod) => {
      const dest = folders[mod.game];
      if (!dest) return;
      const prereqs = resolveMissingPrereqMods(
        mod,
        catalog.mods,
        modsById,
        dest,
        installed,
        downloads,
      );
      if (prereqs === null) return;

      inFlightCheckRef.current.add(mod.id);
      try {
        for (const dep of prereqs) {
          const ok = await onStartDownload(dep, dest, onMarkInstalled);
          if (!ok) return;
        }
        await onStartDownload(mod, dest, onMarkInstalled);
      } finally {
        inFlightCheckRef.current.delete(mod.id);
      }
    },
    [
      folders,
      catalog.mods,
      modsById,
      installed,
      downloads,
      onStartDownload,
      onMarkInstalled,
    ],
  );

  // Warn before overwriting an existing Minecraft instance folder.
  const installMod = useCallback(
    async (mod: Mod) => {
      const dest = folders[mod.game];
      const curStatus = downloads[mod.id]?.status;
      if (
        !dest ||
        inFlightCheckRef.current.has(mod.id) ||
        curStatus === "downloading" ||
        curStatus === "extracting"
      ) {
        return;
      }

      if (
        mod.game === selectedGame &&
        folderCheck === "missing" &&
        (mod.requireFile?.trim() || activeReqFile)
      ) {
        return;
      }

      const prereqs = resolveMissingPrereqMods(
        mod,
        catalog.mods,
        modsById,
        dest,
        installed,
        downloads,
      );
      if (prereqs === null) return;
      if (
        prereqs.some((dep) => {
          const st = downloads[dep.id]?.status;
          return st === "downloading" || st === "extracting";
        })
      ) {
        return;
      }

      if (isMinecraftPack(mod)) {
        inFlightCheckRef.current.add(mod.id);
        try {
          if (await InstanceExists(dest, mod.instanceName || mod.name)) {
            setConfirmMod(mod);
            return;
          }
        } catch (e) {
          console.error("instance check failed", e);
        } finally {
          inFlightCheckRef.current.delete(mod.id);
        }
      }
      void runInstall(mod);
    },
    [
      folders,
      downloads,
      selectedGame,
      folderCheck,
      activeReqFile,
      catalog.mods,
      modsById,
      installed,
      runInstall,
    ],
  );

  const cacheBanner =
    catalogSource === "cache" && status === "ready" ? (
      <div
        role="status"
        className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
      >
        <span className="flex items-center gap-2">
          <WifiOff className="size-4 shrink-0" />
          Offline mode — showing saved catalog.
        </span>
        <Button type="button" variant="outline" size="xs" onClick={onReload}>
          <RefreshCw className="size-3.5" />
          Retry
        </Button>
      </div>
    ) : null;

  let body: React.ReactNode;
  if (status === "loading") {
    body = (
      <div
        aria-busy="true"
        aria-label="Loading catalog"
        className="grid grid-cols-1 gap-4 md:grid-cols-2"
      >
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex items-center gap-4 rounded-xl bg-card px-4 py-5 ring-1 ring-foreground/10 animate-pulse"
          >
            <div className="size-12 shrink-0 rounded-lg bg-muted" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-28 rounded bg-muted" />
              <div className="h-3 w-44 rounded bg-muted/70" />
            </div>
            <div className="size-5 shrink-0 rounded bg-muted/50" />
          </div>
        ))}
      </div>
    );
  } else if (status === "error" && catalog.mods.length === 0) {
    const friendly = formatUserError(
      error ?? "Check your connection and try again.",
    );
    body = (
      <EmptyState
        icon={<AlertCircle className="size-8 text-warning" />}
        title="Couldn't load the catalog"
        description={
          <span className="block space-y-1.5 select-text cursor-text">
            <span className="block">{friendly.summary}</span>
            {friendly.detail && (
              <details className="text-left">
                <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground text-center">
                  Technical details
                </summary>
                <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">
                  {friendly.detail}
                </span>
              </details>
            )}
          </span>
        }
        action={
          <Button variant="outline" size="default" onClick={onReload}>
            <RefreshCw className="size-4" /> Retry
          </Button>
        }
      />
    );
  } else if (catalog.mods.length === 0) {
    body = (
      <EmptyState
        icon={<Package className="size-8 opacity-40" />}
        title="The catalog is empty right now."
        action={
          <Button variant="outline" size="default" onClick={onReload}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        }
      />
    );
  } else if (selectedGame === null) {
    body = (
      <>
        {cacheBanner}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Object.entries(grouped).map(([game, mods]) => {
            const folder = folders[game];
            let installedCount = 0;
            let updatesCount = 0;

            if (folder) {
              for (const mod of mods) {
                const rec = installed[mod.id];
                const scoped = isInstalledInFolder(rec?.path, folder)
                  ? rec
                  : undefined;
                const dl = downloads[mod.id];
                const sessionDone =
                  dl?.status === "done" &&
                  (!dl.folder || isSameFolder(dl.folder, folder));
                if (scoped || sessionDone) installedCount++;
                if (
                  scoped &&
                  mod.version &&
                  scoped.version !== mod.version &&
                  !sessionDone
                ) {
                  updatesCount++;
                }
              }
            }

            const statusNote = !folder
              ? { label: "Folder needed", className: "text-warning" }
              : updatesCount > 0
                ? {
                    label: `${updatesCount} ${updatesCount === 1 ? "update" : "updates"} available`,
                    className: "text-warning",
                  }
                : installedCount > 0
                  ? {
                      label: `${installedCount} installed`,
                      className: "text-success",
                    }
                  : null;

            return (
              <NavCard
                key={game}
                title={game}
                icon={getGameIcon(game)}
                description={
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{getGameCountLabel(mods)}</span>
                    {statusNote && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className={statusNote.className}>
                          {statusNote.label}
                        </span>
                      </>
                    )}
                  </span>
                }
                onClick={() => onSelectGame(game)}
              />
            );
          })}
        </div>
      </>
    );
  } else {
    const mods = grouped[selectedGame] ?? [];
    const isDefaultFolder = Boolean(
      activeFolder && activeDefault && isSameFolder(activeFolder, activeDefault),
    );
    const isMinecraft = selectedGame.toLowerCase() === "minecraft";

    body = (
      <div>
        {cacheBanner}

        <button
          type="button"
          onClick={() => onSelectGame(null)}
          className="mb-4 flex items-center gap-1 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ChevronLeft className="size-4" />
          Back to games
        </button>

        {isMinecraft && prismInstalled === false && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-xs"
          >
            <span className="flex items-center gap-2 text-warning">
              <AlertCircle className="size-4 shrink-0" />
              PrismLauncher isn't installed yet. Install it so you can launch
              these modpacks.
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onOpenMinecraftPatch}
            >
              Set up PrismLauncher
            </Button>
          </div>
        )}

        <div className="mb-5 rounded-xl border border-border bg-card/70 px-3.5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="text-xs font-medium text-muted-foreground">
                  {isMinecraft ? "Instances folder" : "Game folder"}
                </span>
                {isDefaultFolder && <Badge>Default</Badge>}
              </div>
              {activeFolder ? (
                <p
                  title={activeFolder}
                  className="mt-1 truncate font-mono text-xs text-foreground select-text cursor-text"
                >
                  {activeFolder}
                </p>
              ) : (
                <p className="mt-1 text-xs text-warning">
                  No folder selected yet — choose where {selectedGame} is
                  installed.
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {activeDefault && !isDefaultFolder && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onSetFolder(selectedGame, activeDefault)}
                >
                  Default
                </Button>
              )}
              <Button
                type="button"
                variant={activeFolder ? "outline" : "brand"}
                size="sm"
                onClick={handleChooseFolder}
              >
                <FolderOpen className="size-3.5" />
                {activeFolder ? "Change" : "Set folder"}
              </Button>
            </div>
          </div>

          {activeFolder && activeReqFile && folderCheck === "checking" && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Checking folder…
            </p>
          )}
          {activeFolder && activeReqFile && folderCheck === "ok" && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-success">
              <CheckCircle2 className="size-3.5 shrink-0" />
              {activeReqFile} verified
            </p>
          )}
          {activeFolder && activeReqFile && folderCheck === "missing" && (
            <p
              role="alert"
              className="mt-2 flex items-start gap-1.5 text-xs text-warning"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {activeReqFile} not found — in Steam, right-click the game →
                Manage → Browse local files.
              </span>
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {mods.map((mod) => {
            const folder = folders[mod.game];
            const rec = installed[mod.id];
            const scopedInstalled = isInstalledInFolder(rec?.path, folder)
              ? rec
              : undefined;
            const missingRequires = getMissingRequires(
              mod,
              modsById,
              folder,
              installed,
              downloads,
            );
            const folderMissingFile =
              folderCheck === "missing"
                ? mod.requireFile?.trim() || activeReqFile
                : undefined;
            return (
              <ModCard
                key={mod.id}
                mod={mod}
                state={downloads[mod.id]}
                installed={scopedInstalled}
                folder={folder}
                folderMissingFile={folderMissingFile}
                missingRequires={missingRequires}
                onInstall={() => installMod(mod)}
                onCancel={() => {
                  void onCancelDownload(mod.id);
                }}
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <>
      {body}

      <AlertDialog
        open={confirmMod !== null}
        onOpenChange={(open) => !open && setConfirmMod(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Instance already exists</AlertDialogTitle>
            <AlertDialogDescription>
              An instance named{" "}
              <span className="font-medium text-foreground">
                {confirmMod?.instanceName || confirmMod?.name}
              </span>{" "}
              already exists in this folder. Reinstalling will overwrite its
              files — worlds and saves inside the instance may be lost.
              Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmMod(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (confirmMod) void runInstall(confirmMod);
                setConfirmMod(null);
              }}
            >
              Overwrite
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
