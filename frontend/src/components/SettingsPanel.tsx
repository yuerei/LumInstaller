import { useEffect, useState } from "react";
import { AlertCircle, Folder, FolderOpen, Check, Sparkles } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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

  return (
    <div className="space-y-3 max-w-2xl">
      <p className="text-sm text-muted-foreground mb-4">
        Choose where downloads install for each game.
      </p>

      {games.map((game) => {
        const path = folders[game];
        const def = defaults[game];
        const hasDefault = Boolean(def);
        const isDefault = Boolean(path) && path === def;
        const reqFile = requiredFiles[game];
        const status = reqFile ? fileStatus[game] : "ok";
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
                    <p className="text-xs text-muted-foreground truncate flex items-center gap-1 mt-0.5">
                      {isVerified && (
                        <Check className="size-3.5 text-brand shrink-0" />
                      )}
                      {path}
                      {isDefault && (
                        <span className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide font-mono">
                          default
                        </span>
                      )}
                    </p>
                    {isMissing && reqFile && (
                      <p className="text-xs text-amber-400/90 flex items-center gap-1 mt-1">
                        <AlertCircle className="size-3.5 shrink-0" />
                        {reqFile} not found in this folder
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-amber-400/80 mt-0.5">
                    No folder set
                  </p>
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
                    <Sparkles className="size-4 mr-1" />
                    Default
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => pick(game)}>
                  <FolderOpen className="size-4 mr-1" />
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
