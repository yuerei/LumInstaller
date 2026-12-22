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

/**
 * Resolves and caches a game's default folder using a shared in-flight promise
 * map so concurrent callers (e.g. parent seeding and SettingsPanel) all receive
 * the resolved default path. Failed lookups are evicted so retries work.
 */
export function resolveGameDefault(
  cache: Map<string, Promise<string>>,
  game: string,
  fetchDefault: (game: string) => Promise<string>,
  onResolved?: (game: string, def: string) => void,
): Promise<string> {
  const existing = cache.get(game);
  if (existing) return existing;
  const promise = fetchDefault(game)
    .then((def) => {
      const value = def || "";
      onResolved?.(game, value);
      return value;
    })
    .catch((e) => {
      cache.delete(game);
      console.error("default folder resolve failed", game, e);
      return "";
    });
  cache.set(game, promise);
  return promise;
}

export function useGameFolders(games: string[]) {
  const [folders, setFolders] = useState<Record<string, string>>(readSavedFolders);
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const defaultPromisesRef = useRef<Map<string, Promise<string>>>(new Map());

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(folders));
    } catch {
      /* ignore quota / privacy mode errors */
    }
  }, [folders]);

  const resolveDefault = useCallback(
    (game: string): Promise<string> =>
      resolveGameDefault(
        defaultPromisesRef.current,
        game,
        DefaultGameFolder,
        (g, def) => setDefaults((prev) => ({ ...prev, [g]: def })),
      ),
    [],
  );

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
