import { useEffect, useState } from "react";
import {
  AlertCircle,
  Folder,
  FolderOpen,
  Check,
  Sparkles,
  Loader2,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { ChooseFolder, VerifyGameFile } from "../../wailsjs/go/main/App";

export function SettingsPanel({
  games,
  folders,
  defaults,
  requiredFiles = {},
  onEnsureDefaults,
  onSetFolder,
}: {
  games: string[];
  folders: Record<string, string>;
  defaults: Record<string, string>;
  requiredFiles?: Record<string, string>;
  onEnsureDefaults: (games: string[]) => Promise<void>;
  onSetFolder: (game: string, path: string) => void;
}) {
  const [fileStatus, setFileStatus] = useState<
    Record<string, "checking" | "ok" | "missing">
  >({});

  useEffect(() => {
    onEnsureDefaults(games);
  }, [games, onEnsureDefaults]);

  useEffect(() => {
    let cancelled = false;
    const checks = games
      .map((game) => ({
        game,
        path: folders[game],
        reqFile: requiredFiles[game],
      }))
      .filter(
        (entry): entry is { game: string; path: string; reqFile: string } =>
          Boolean(entry.path && entry.reqFile),
      );

    if (checks.length === 0) {
      setFileStatus({});
      return;
    }

    const initial: Record<string, "checking" | "ok" | "missing"> = {};
    for (const { game } of checks) initial[game] = "checking";
    setFileStatus(initial);

    for (const { game, path, reqFile } of checks) {
      VerifyGameFile(path, reqFile)
        .then(() => {
          if (!cancelled) {
            setFileStatus((prev) => ({ ...prev, [game]: "ok" }));
          }
        })
        .catch(() => {
          if (!cancelled) {
            setFileStatus((prev) => ({ ...prev, [game]: "missing" }));
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [games, folders, requiredFiles]);

  async function pick(game: string) {
    try {
      const path = await ChooseFolder();
      if (path) onSetFolder(game, path);
    } catch (e) {
      console.error("folder pick failed", e);
    }
  }

  if (games.length === 0) {
    return (
      <EmptyState
        icon={<Folder className="size-8" />}
        title="No games loaded yet"
        description="Once the catalog loads, you can configure install folders here."
      />
    );
  }

  return (
    <div className="space-y-3 max-w-2xl">
      {games.map((game) => {
        const path = folders[game];
        const def = defaults[game];
        const hasDefault = Boolean(def);
        const isDefault = Boolean(path) && path === def;
        const reqFile = requiredFiles[game];
        const status = reqFile ? fileStatus[game] : "ok";
        const isChecking = Boolean(path && reqFile && status === "checking");
        const isMissing = Boolean(path && reqFile && status === "missing");
        const isVerified = Boolean(path && (!reqFile || status === "ok"));
        return (
          <Card key={game}>
            <CardContent className="flex items-center gap-4 py-4">
              <div className="flex items-center justify-center size-10 rounded-lg bg-brand/15 text-brand shrink-0">
                <Folder className="size-5" />
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="font-medium">{game}</h3>
                {path ? (
                  <>
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                      {isVerified && (
                        <Check className="size-3.5 text-success shrink-0" />
                      )}
                      <span
                        title={path}
                        className="text-xs text-muted-foreground truncate select-text cursor-text"
                      >
                        {path}
                      </span>
                      {isDefault && (
                        <Badge tone="muted" className="shrink-0">
                          Default
                        </Badge>
                      )}
                    </div>
                    {isChecking && (
                      <p
                        role="status"
                        aria-live="polite"
                        className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1"
                      >
                        <Loader2 className="size-3.5 animate-spin shrink-0" />
                        Checking folder…
                      </p>
                    )}
                    {isMissing && reqFile && (
                      <div role="alert" className="mt-1 space-y-0.5 text-xs">
                        <p className="text-warning flex items-center gap-1">
                          <AlertCircle className="size-3.5 shrink-0" />
                          {reqFile} not found in this folder
                        </p>
                        <p className="text-muted-foreground">
                          In Steam, right-click {game} → Manage → Browse local
                          files.
                        </p>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-warning mt-0.5">No folder set</p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {hasDefault && !isDefault && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onSetFolder(game, def)}
                    title={`Use default: ${def}`}
                  >
                    <Sparkles className="size-4" />
                    Default
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => pick(game)}>
                  <FolderOpen className="size-4" />
                  {path ? "Change" : "Set folder"}
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
