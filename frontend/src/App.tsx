import { useState, useMemo } from "react";
import { Sidebar, type Tab } from "@/components/Sidebar";
import { CatalogView } from "@/components/CatalogView";
import { PatchView } from "@/components/PatchView";
import { SettingsPanel } from "@/components/SettingsPanel";
import { UpdateBanner } from "@/components/UpdateBanner";

import { useGameFolders } from "@/hooks/useGameFolders";
import { useCatalog } from "@/hooks/useCatalog";
import { useUpdate } from "@/hooks/useUpdate";
import { useDownloads } from "@/hooks/useDownloads";
import { useInstalled } from "@/hooks/useInstalled";
import { useSteamPatch } from "@/hooks/useSteamPatch";

import { patches } from "@/data/patches";

function App() {
  const [active, setActive] = useState<Tab>("catalog");
  const [selectedPatch, setSelectedPatch] = useState<string | null>(null);

  const {
    catalog,
    status: catalogStatus,
    error: catalogError,
    reload: reloadCatalog,
  } = useCatalog();

  const gameList = useMemo(
    () => [...new Set(catalog.mods.map((m) => m.game))],
    [catalog],
  );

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
  const { downloads, start: startDownload } = useDownloads();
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

  // Navigating via the sidebar always resets any open drill-down.
  const navigate = (tab: Tab) => {
    setActive(tab);
    setSelectedPatch(null);
  };

  const header =
    active === "catalog"
      ? { title: "Catalog", subtitle: "Browse and install mods and menus" }
      : active === "patch"
        ? activePatch
          ? { title: activePatch.title, subtitle: activePatch.description }
          : { title: "Patch", subtitle: "Apply patches to your games" }
        : { title: "Settings", subtitle: "Configure download folders per game" };

  return (
    <div className="flex h-screen bg-background text-foreground">
      <Sidebar active={active} version={version} onNavigate={navigate} />

      <main className="flex-1 overflow-y-auto">
        {update && (
          <UpdateBanner
            update={update}
            status={updateStatus}
            progress={updateProgress}
            error={updateError}
            canSelfUpdate={canSelfUpdate}
            onUpdate={applyUpdate}
            onDismiss={dismiss}
          />
        )}

        <header className="border-b border-border px-8 py-6">
          <h2 className="text-2xl font-semibold">{header.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{header.subtitle}</p>
        </header>

        <div className="p-8">
          {active === "catalog" && (
            <CatalogView
              catalog={catalog}
              status={catalogStatus}
              error={catalogError}
              onReload={reloadCatalog}
              folders={folders}
              downloads={downloads}
              onStartDownload={startDownload}
              installed={installed}
              onMarkInstalled={markInstalled}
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
