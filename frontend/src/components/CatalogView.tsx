import { useState, useMemo, useCallback, useRef } from "react";
import {
  Gamepad2,
  Package,
  ChevronLeft,
  AlertCircle,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { NavCard } from "@/components/NavCard";
import { ModCard } from "@/components/ModCard";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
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
import type { DownloadState } from "@/hooks/useDownloads";
import {
  getMissingRequires,
  isInstalledInFolder,
  type InstalledMod,
} from "@/hooks/useInstalled";
import { type Catalog, type Mod, isMinecraftPack } from "@/data/catalog";
import { InstanceExists } from "../../wailsjs/go/main/App";

export function CatalogView({
  catalog,
  status,
  error,
  onReload,
  folders,
  downloads,
  onStartDownload,
  installed,
  onMarkInstalled,
}: {
  catalog: Catalog;
  status: "loading" | "ready" | "error";
  error: string | null;
  onReload: () => void;
  folders: Record<string, string>;
  downloads: Record<string, DownloadState>;
  onStartDownload: (
    mod: Mod,
    destFolder: string,
    onInstalled?: (rec: InstalledMod) => void,
  ) => Promise<boolean>;
  installed: Record<string, InstalledMod>;
  onMarkInstalled: (rec: InstalledMod) => void;
}) {
  const [selectedGame, setSelectedGame] = useState<string | null>(null);
  const [confirmMod, setConfirmMod] = useState<Mod | null>(null);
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

  const runInstall = useCallback(
    (mod: Mod) => onStartDownload(mod, folders[mod.game], onMarkInstalled),
    [onStartDownload, folders, onMarkInstalled],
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
        curStatus === "extracting" ||
        getMissingRequires(mod, modsById, dest, installed, downloads).length > 0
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
      runInstall(mod);
    },
    [folders, downloads, modsById, installed, runInstall],
  );

  let body: React.ReactNode;
  if (status === "loading") {
    body = (
      <EmptyState
        icon={<Loader2 className="size-7 animate-spin text-brand" />}
        title="Loading catalog…"
      />
    );
  } else if (status === "error" && catalog.mods.length === 0) {
    body = (
      <EmptyState
        icon={<AlertCircle className="size-8 text-amber-400/80" />}
        title="Couldn't load the catalog"
        description={error ?? "Check your connection and try again."}
        action={
          <Button variant="outline" size="sm" onClick={onReload}>
            <RefreshCw className="size-4 mr-1" /> Retry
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
          <Button variant="outline" size="sm" onClick={onReload}>
            <RefreshCw className="size-4 mr-1" /> Refresh
          </Button>
        }
      />
    );
  } else if (selectedGame === null) {
    body = (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(grouped).map(([game, mods]) => (
          <NavCard
            key={game}
            title={game}
            icon={<Gamepad2 className="size-6" />}
            description={
              <span className="flex items-center gap-1">
                <Package className="size-3.5" />
                {mods.length} {mods.length === 1 ? "item" : "items"}
              </span>
            }
            onClick={() => setSelectedGame(game)}
          />
        ))}
      </div>
    );
  } else {
    const mods = grouped[selectedGame] ?? [];
    body = (
      <div>
        <button
          type="button"
          onClick={() => setSelectedGame(null)}
          className="mb-5 flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          Back to games
        </button>

        <div className="mb-4 flex items-center gap-2">
          <Gamepad2 className="size-5 text-brand" />
          <h3 className="text-xl font-semibold">{selectedGame}</h3>
          <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
            {mods.length}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
            return (
              <ModCard
                key={mod.id}
                mod={mod}
                state={downloads[mod.id]}
                installed={scopedInstalled}
                folder={folder}
                missingRequires={missingRequires}
                onInstall={() => installMod(mod)}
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
              files — worlds and saves inside the instance may be lost. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmMod(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmMod) runInstall(confirmMod);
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
