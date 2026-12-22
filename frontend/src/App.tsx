import { useState, useMemo, useEffect, useCallback, type ReactNode } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { Sidebar, type Tab, type ActiveDownload } from "@/components/Sidebar";
import { CatalogView } from "@/components/CatalogView";
import { PatchView } from "@/components/PatchView";
import { SettingsPanel } from "@/components/SettingsPanel";
import { UpdateBanner } from "@/components/UpdateBanner";
import { Button } from "@/components/ui/button";

import { useGameFolders } from "@/hooks/useGameFolders";
import { useCatalog } from "@/hooks/useCatalog";
import { useUpdate } from "@/hooks/useUpdate";
import { useDownloads } from "@/hooks/useDownloads";
import { useInstalled } from "@/hooks/useInstalled";
import { useSteamPatch } from "@/hooks/useSteamPatch";

import { isMinecraftPack } from "@/data/catalog";
import { patches } from "@/data/patches";

function formatUpdatedDate(raw?: string): string | null {
  if (!raw) return null;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

function App() {
  const [active, setActive] = useState<Tab>("catalog");
  const [selectedGame, setSelectedGame] = useState<string | null>(null);
  const [selectedPatch, setSelectedPatch] = useState<string | null>(null);

  const {
    catalog,
    status: catalogStatus,
    error: catalogError,
    source: catalogSource,
    reload: reloadCatalog,
  } = useCatalog();

  const gameList = useMemo(
    () => [...new Set(catalog.mods.map((m) => m.game))],
    [catalog],
  );

  const modsById = useMemo(() => {
    const map: Record<string, (typeof catalog.mods)[number]> = {};
    for (const mod of catalog.mods) {
      map[mod.id] = mod;
    }
    return map;
  }, [catalog]);

  const requiredFiles = useMemo(() => {
    const map: Record<string, string> = {};
    for (const mod of catalog.mods) {
      const req = mod.requireFile?.trim();
      if (req && !map[mod.game]) {
        map[mod.game] = req;
      }
    }
    return map;
  }, [catalog]);

  const { folders, defaults, setFolder, ensureDefaults } =
    useGameFolders(gameList);
  const {
    downloads,
    start: startDownload,
    cancel: cancelDownload,
  } = useDownloads();
  const { installed, markInstalled } = useInstalled();
  const steamPatch = useSteamPatch();

  const {
    version,
    update,
    dismiss,
    status: updateStatus,
    progress: updateProgress,
    error: updateError,
    applyUpdate,
    canSelfUpdate,
  } = useUpdate();

  const activePatch = useMemo(
    () => patches.find((p) => p.id === selectedPatch) ?? null,
    [selectedPatch],
  );

  const activeDownloads = useMemo<ActiveDownload[]>(() => {
    const list: ActiveDownload[] = [];
    for (const [modId, dl] of Object.entries(downloads)) {
      if (dl.status === "downloading" || dl.status === "extracting") {
        const mod = modsById[modId];
        if (mod) {
          list.push({
            modId,
            name: mod.name,
            game: mod.game,
            status: dl.status,
            percent: dl.percent,
          });
        }
      }
    }
    return list;
  }, [downloads, modsById]);

  const selectedGameMods = useMemo(
    () =>
      selectedGame ? catalog.mods.filter((m) => m.game === selectedGame) : [],
    [catalog, selectedGame],
  );

  const updatedLabel = useMemo(
    () => formatUpdatedDate(catalog.updatedAt),
    [catalog.updatedAt],
  );

  // Switching tabs preserves drill-down state; clicking the already-active tab resets it.
  const navigate = useCallback(
    (tab: Tab) => {
      if (tab === active) {
        if (tab === "catalog") setSelectedGame(null);
        if (tab === "patch") setSelectedPatch(null);
        return;
      }
      setActive(tab);
    },
    [active],
  );

  const openGame = useCallback((game: string) => {
    setActive("catalog");
    setSelectedGame(game);
  }, []);

  const openMinecraftPatch = useCallback(() => {
    setActive("patch");
    setSelectedPatch("minecraft");
  }, []);

  // Esc and Alt+Left navigate back from drill-down views when no modal or text input is active.
  useEffect(() => {
    const canGoBack =
      (active === "catalog" && selectedGame !== null) ||
      (active === "patch" && selectedPatch !== null);
    if (!canGoBack) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const isBackKey =
        e.key === "Escape" || (e.altKey && e.key === "ArrowLeft");
      if (!isBackKey) return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"]')) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      if (active === "catalog") {
        setSelectedGame(null);
      } else if (active === "patch") {
        setSelectedPatch(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, selectedGame, selectedPatch]);

  const gameItemWord =
    selectedGameMods.length > 0 && selectedGameMods.every(isMinecraftPack)
      ? selectedGameMods.length === 1
        ? "modpack"
        : "modpacks"
      : selectedGameMods.length === 1
        ? "mod"
        : "mods";

  const breadcrumbButtonClass =
    "cursor-pointer rounded text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand";

  let headerTitle: ReactNode;
  let headerSubtitle: string;

  if (active === "catalog") {
    if (selectedGame) {
      headerTitle = (
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedGame(null)}
            className={breadcrumbButtonClass}
          >
            Catalog
          </button>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground/60"
          />
          <span className="truncate text-foreground">{selectedGame}</span>
        </span>
      );
      headerSubtitle = `${selectedGameMods.length} ${gameItemWord}`;
    } else {
      headerTitle = "Catalog";
      headerSubtitle = "Curated mods and modpacks for your group";
    }
  } else if (active === "patch") {
    if (activePatch) {
      headerTitle = (
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedPatch(null)}
            className={breadcrumbButtonClass}
          >
            Patch
          </button>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground/60"
          />
          <span className="truncate text-foreground">{activePatch.title}</span>
        </span>
      );
      headerSubtitle = activePatch.description;
    } else {
      headerTitle = "Patch";
      headerSubtitle = "Set up launchers and apply game patches";
    }
  } else {
    headerTitle = "Settings";
    headerSubtitle = "Manage install folders for each game";
  }

  return (
    <div className="flex h-screen bg-background text-foreground">
      <Sidebar
        active={active}
        version={version}
        onNavigate={navigate}
        activeDownloads={activeDownloads}
        onOpenGame={openGame}
        updateSlot={
          update ? (
            <UpdateBanner
              update={update}
              status={updateStatus}
              progress={updateProgress}
              error={updateError}
              canSelfUpdate={canSelfUpdate}
              onUpdate={applyUpdate}
              onDismiss={dismiss}
            />
          ) : undefined
        }
      />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-[77px] shrink-0 items-center justify-between gap-4 border-b border-border px-8">
          <div className="min-w-0">
            <h2 className="truncate text-xl font-semibold leading-tight tracking-tight">
              {headerTitle}
            </h2>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              {headerSubtitle}
            </p>
          </div>

          {active === "catalog" && (
            <div className="flex shrink-0 items-center gap-3">
              {!selectedGame && updatedLabel && (
                <span className="text-xs text-muted-foreground">
                  Updated {updatedLabel}
                </span>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={reloadCatalog}
                disabled={catalogStatus === "loading"}
              >
                <RefreshCw
                  className={catalogStatus === "loading" ? "animate-spin" : ""}
                />
                Refresh
              </Button>
            </div>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-8">
          {active === "catalog" && (
            <CatalogView
              catalog={catalog}
              status={catalogStatus}
              error={catalogError}
              catalogSource={catalogSource}
              onReload={reloadCatalog}
              selectedGame={selectedGame}
              onSelectGame={setSelectedGame}
              folders={folders}
              defaults={defaults}
              requiredFiles={requiredFiles}
              onSetFolder={setFolder}
              downloads={downloads}
              onStartDownload={startDownload}
              onCancelDownload={cancelDownload}
              installed={installed}
              onMarkInstalled={markInstalled}
              onOpenMinecraftPatch={openMinecraftPatch}
            />
          )}
          {active === "patch" && (
            <PatchView
              activePatch={activePatch}
              steam={steamPatch}
              onSelect={setSelectedPatch}
              onBack={() => setSelectedPatch(null)}
            />
          )}
          {active === "settings" && (
            <SettingsPanel
              games={gameList}
              folders={folders}
              defaults={defaults}
              requiredFiles={requiredFiles}
              onEnsureDefaults={ensureDefaults}
              onSetFolder={setFolder}
            />
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
