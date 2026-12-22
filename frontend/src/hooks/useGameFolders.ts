import { useState, useEffect, useCallback, useRef } from "react";
import { DefaultGameFolder } from "../../wailsjs/go/main/App";

const STORAGE_KEY = "luminstaller.gameFolders";

function readSavedFolders(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function useGameFolders(games: string[]) {
  const [folders, setFolders] = useState<Record<string, string>>(readSavedFolders);
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const fetchedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(folders));
    } catch {
      /* ignore quota / privacy mode errors */
    }
  }, [folders]);

  const resolveDefault = useCallback(async (game: string): Promise<string> => {
    if (fetchedRef.current.has(game)) return "";
    fetchedRef.current.add(game);
    try {
      const def = await DefaultGameFolder(game);
      setDefaults((prev) => ({ ...prev, [game]: def || "" }));
      return def || "";
    } catch (e) {
      fetchedRef.current.delete(game);
      console.error("default folder resolve failed", game, e);
      return "";
    }
  }, []);

  // For any game without a saved folder, ask the backend for a sensible
  // default (e.g. Minecraft -> %APPDATA%\PrismLauncher\instances) and seed it.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const game of games) {
        if (folders[game]) continue;
        const def = await resolveDefault(game);
        if (!cancelled && def) {
          setFolders((prev) => (prev[game] ? prev : { ...prev, [game]: def }));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Only react to the set of games; folder edits shouldn't re-trigger seeding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games, resolveDefault]);

  const ensureDefaults = useCallback(
    async (targetGames: string[]) => {
      for (const game of targetGames) {
        if (fetchedRef.current.has(game)) continue;
        await resolveDefault(game);
      }
    },
    [resolveDefault],
  );

  const setFolder = useCallback(
    (game: string, path: string) =>
      setFolders((prev) => ({ ...prev, [game]: path })),
    [],
  );

  return { folders, defaults, setFolder, ensureDefaults };
}
