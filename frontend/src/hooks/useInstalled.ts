import { useState, useEffect, useCallback, useRef } from "react";
import {
  GetInstalledMods,
  ReconcileInstalled,
} from "../../wailsjs/go/main/App";
import type { main } from "../../wailsjs/go/models";
import type { Mod } from "@/data/catalog";
import type { DownloadState } from "@/hooks/useDownloads";

export type InstalledMod = main.InstalledMod;

function toMap(mods: InstalledMod[]): Record<string, InstalledMod> {
  const map: Record<string, InstalledMod> = {};
  for (const m of mods) map[m.id] = m;
  return map;
}

function normalizePath(p: string): string {
  const slashed = p.trim().replace(/\\/g, "/");
  const trimmed = slashed.replace(/\/+$/, "");
  if (trimmed === "" && slashed.startsWith("/")) return "/";
  if (/^[a-zA-Z]:$/.test(trimmed)) return `${trimmed.toLowerCase()}/`;
  return trimmed.toLowerCase();
}

/** Exact folder match, case-insensitive and separator-agnostic. */
export function isSameFolder(
  a: string | undefined,
  b: string | undefined,
): boolean {
  if (!a || !b) return false;
  const normA = normalizePath(a);
  const normB = normalizePath(b);
  return Boolean(normA) && normA === normB;
}

/**
 * True when an installed record's path lives in the currently configured game
 * folder (exact match for legacy folder records, direct child file/instance
 * directory, or nested path such as `BepInEx/plugins/Mod.dll` inside `folder`).
 * Case-insensitive and separator-agnostic.
 */
export function isInstalledInFolder(
  installedPath: string | undefined,
  folder: string | undefined,
): boolean {
  if (!installedPath || !folder) return false;
  const normInstalled = normalizePath(installedPath);
  const normFolder = normalizePath(folder);
  if (!normInstalled || !normFolder) return false;
  if (normInstalled === normFolder) return true;
  const prefix = normFolder.endsWith("/") ? normFolder : `${normFolder}/`;
  if (!normInstalled.startsWith(prefix)) return false;
  const rest = normInstalled.slice(prefix.length);
  return rest.length > 0;
}

/**
 * Returns display names of any catalog dependencies declared in `mod.requires`
 * that are not yet installed (persisted or freshly completed in this session)
 * inside the active `folder`.
 */
export function getMissingRequires(
  mod: Mod,
  modsById: Record<string, Mod>,
  folder: string | undefined,
  installed: Record<string, InstalledMod>,
  downloads: Record<string, DownloadState>,
): string[] {
  if (!mod.requires?.length) return [];
  const missing: string[] = [];
  for (const depId of mod.requires) {
    const installedHere = isInstalledInFolder(installed[depId]?.path, folder);
    const dl = downloads[depId];
    const sessionDoneHere =
      dl?.status === "done" && isSameFolder(dl.folder, folder);
    if (!installedHere && !sessionDoneHere) {
      missing.push(modsById[depId]?.name ?? depId);
    }
  }
  return missing;
}

export function useInstalled() {
  const [installed, setInstalled] = useState<Record<string, InstalledMod>>({});
  const reqIdRef = useRef(0);

  // On mount, reconcile against disk so records for deleted instances/files are
  // pruned and the catalog reflects what's actually installed.
  useEffect(() => {
    const reqId = ++reqIdRef.current;
    (async () => {
      try {
        const list = await ReconcileInstalled();
        if (reqId === reqIdRef.current) {
          setInstalled((prev) => ({ ...toMap(list), ...prev }));
        }
      } catch (e) {
        console.error("reconcile installed failed", e);
        try {
          const list = await GetInstalledMods();
          if (reqId === reqIdRef.current) {
            setInstalled((prev) => ({ ...toMap(list), ...prev }));
          }
        } catch {
          /* ignore */
        }
      }
    })();
    return () => {
      reqIdRef.current++;
    };
  }, []);

  // Optimistically merge a record into local state (after a successful install)
  // without a round-trip.
  const markInstalled = useCallback((rec: InstalledMod) => {
    setInstalled((prev) => ({ ...prev, [rec.id]: rec }));
  }, []);

  return { installed, markInstalled };
}
