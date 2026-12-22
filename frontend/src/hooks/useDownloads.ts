import { useState, useEffect, useCallback, useRef } from "react";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import {
  CancelDownload,
  Download,
  InstallMinecraftPack,
  InstallZipMod,
  RecordInstalledMod,
  VerifyGameFile,
} from "../../wailsjs/go/main/App";
import { type Mod, isExtractedZipMod, isMinecraftPack } from "@/data/catalog";
import type { InstalledMod } from "@/hooks/useInstalled";

export interface DownloadState {
  status: "idle" | "downloading" | "extracting" | "done" | "error";
  percent: number;
  downloaded: number;
  total: number;
  speedBps: number;
  etaSeconds: number;
  /** Destination folder used for this download/install. */
  folder?: string;
  /** Directory path to open after install completes. */
  installPath?: string;
  /** Human-readable status detail, e.g. "Extracting…". */
  message?: string;
  error?: string;
}

/** Mirrors the Go `DownloadProgress` struct emitted on "download:progress". */
export interface DownloadProgressEvent {
  modId: string;
  downloaded: number;
  total: number;
  percent: number;
  speedBps: number;
  etaSeconds: number;
  done: boolean;
}

/** Mirrors the Go `InstallProgress` struct emitted on "install:progress". */
export interface InstallProgressEvent {
  modId: string;
  extracted: number;
  total: number;
  percent: number;
  done: boolean;
  message: string;
}

const initial: DownloadState = {
  status: "idle",
  percent: 0,
  downloaded: 0,
  total: 0,
  speedBps: 0,
  etaSeconds: 0,
};

/**
 * Applies a download progress tick only while the entry is in `"downloading"`.
 * `start()` owns phase transitions so `done: true` never flashes a pack to
 * `"done"` before extraction starts and late events never overwrite `"error"`.
 */
export function applyDownloadProgress(
  prev: Record<string, DownloadState>,
  p: DownloadProgressEvent,
): Record<string, DownloadState> {
  const cur = prev[p.modId];
  if (cur?.status !== "downloading") return prev;
  return {
    ...prev,
    [p.modId]: {
      ...cur,
      status: "downloading",
      percent: p.percent,
      downloaded: p.downloaded,
      total: p.total,
      speedBps: p.speedBps,
      etaSeconds: p.etaSeconds,
    },
  };
}

/**
 * Applies an install/extract progress tick only while the entry is in
 * `"extracting"`. `start()` owns the final transition to `"done"` / `"error"`.
 */
export function applyInstallProgress(
  prev: Record<string, DownloadState>,
  p: InstallProgressEvent,
): Record<string, DownloadState> {
  const cur = prev[p.modId];
  if (cur?.status !== "extracting") return prev;
  return {
    ...prev,
    [p.modId]: {
      ...cur,
      status: "extracting",
      percent: p.percent,
      message: p.message,
    },
  };
}

export interface InstallDeps {
  inFlight: Set<string>;
  setDownloads: (
    updater: (
      prev: Record<string, DownloadState>,
    ) => Record<string, DownloadState>,
  ) => void;
  download: typeof Download;
  installMinecraftPack: typeof InstallMinecraftPack;
  installZipMod: typeof InstallZipMod;
  recordInstalledMod: typeof RecordInstalledMod;
  verifyGameFile: typeof VerifyGameFile;
}

export async function runModInstall(
  mod: Mod,
  destFolder: string,
  deps: InstallDeps,
  onInstalled?: (rec: InstalledMod) => void,
): Promise<boolean> {
  if (!destFolder || deps.inFlight.has(mod.id)) return false;
  deps.inFlight.add(mod.id);

  deps.setDownloads((prev) => ({
    ...prev,
    [mod.id]: { ...initial, status: "downloading", folder: destFolder },
  }));

  try {
    const reqFile = mod.requireFile?.trim();
    if (reqFile) {
      await deps.verifyGameFile(destFolder, reqFile);
    }

    const zipPath = await deps.download(
      mod.id,
      mod.url,
      destFolder,
      mod.filename,
      mod.sha256 || "",
    );

    const isPack = isMinecraftPack(mod);
    const loader = mod.loader === "fabric" ? "fabric" : "forge";
    const instanceName = isPack ? mod.instanceName || mod.name : "";
    let installPath = zipPath;

    // Minecraft modpacks: extract into a PrismLauncher instance.
    if (isPack) {
      deps.setDownloads((prev) => ({
        ...prev,
        [mod.id]: {
          ...(prev[mod.id] ?? initial),
          status: "extracting",
          percent: 0,
          folder: destFolder,
          message: "Preparing instance…",
        },
      }));
      const loaderVersion =
        loader === "fabric" ? mod.fabric || "" : mod.forge || "";
      installPath = await deps.installMinecraftPack(
        mod.id,
        zipPath,
        instanceName,
        mod.minecraft || "",
        loader,
        loaderVersion,
      );
    } else if (isExtractedZipMod(mod)) {
      deps.setDownloads((prev) => ({
        ...prev,
        [mod.id]: {
          ...(prev[mod.id] ?? initial),
          status: "extracting",
          percent: 0,
          folder: destFolder,
          message: "Extracting mod…",
        },
      }));
      installPath = await deps.installZipMod(
        mod.id,
        zipPath,
        destFolder,
        mod.extractTo!,
        mod.extractSubdir || "",
      );
    }

    // Persist the install so it's remembered across restarts.
    try {
      await deps.recordInstalledMod(
        mod.id,
        mod.name,
        mod.game,
        mod.version || "",
        isPack ? loader : "",
        mod.minecraft || "",
        instanceName,
        installPath,
      );
      onInstalled?.({
        id: mod.id,
        name: mod.name,
        game: mod.game,
        version: mod.version || "",
        loader: isPack ? loader : "",
        minecraft: mod.minecraft || "",
        instanceName,
        path: installPath,
        installedAt: new Date().toISOString(),
      });
    } catch (e) {
      console.error("record install failed", e);
    }

    const openDir =
      isPack || isExtractedZipMod(mod) ? installPath : destFolder;

    deps.setDownloads((prev) => ({
      ...prev,
      [mod.id]: {
        ...(prev[mod.id] ?? initial),
        status: "done",
        percent: 100,
        folder: destFolder,
        installPath: openDir,
      },
    }));
    return true;
  } catch (e) {
    const errMsg = String(e instanceof Error ? e.message : e);
    if (errMsg.includes("DOWNLOAD_CANCELED")) {
      deps.setDownloads((prev) => ({
        ...prev,
        [mod.id]: { ...initial, status: "idle", folder: destFolder },
      }));
      return false;
    }
    deps.setDownloads((prev) => ({
      ...prev,
      [mod.id]: {
        ...(prev[mod.id] ?? initial),
        status: "error",
        folder: destFolder,
        error: errMsg,
      },
    }));
    return false;
  } finally {
    deps.inFlight.delete(mod.id);
  }
}

export function useDownloads() {
  const [downloads, setDownloads] = useState<Record<string, DownloadState>>({});
  const inFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const offDownload = EventsOn(
      "download:progress",
      (p: DownloadProgressEvent) => {
        setDownloads((prev) => applyDownloadProgress(prev, p));
      },
    );

    const offInstall = EventsOn(
      "install:progress",
      (p: InstallProgressEvent) => {
        setDownloads((prev) => applyInstallProgress(prev, p));
      },
    );

    return () => {
      offDownload();
      offInstall();
    };
  }, []);

  const start = useCallback(
    (mod: Mod, destFolder: string, onInstalled?: (rec: InstalledMod) => void) =>
      runModInstall(
        mod,
        destFolder,
        {
          inFlight: inFlightRef.current,
          setDownloads,
          download: Download,
          installMinecraftPack: InstallMinecraftPack,
          installZipMod: InstallZipMod,
          recordInstalledMod: RecordInstalledMod,
          verifyGameFile: VerifyGameFile,
        },
        onInstalled,
      ),
    [],
  );

  const cancel = useCallback(async (modId: string) => {
    try {
      await CancelDownload(modId);
    } catch (e) {
      console.error("cancel download failed", e);
    }
  }, []);

  return { downloads, start, cancel };
}
