import { useState, useEffect, useCallback, useRef } from "react";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import {
  ApplySteamPatch,
  DetectSteamPath,
  IsSteamRunning,
  ChooseFolder,
  CloseSteam,
  RelaunchAsAdmin,
  VerifyGameFile,
} from "../../wailsjs/go/main/App";

export type SteamPatchStatus = "idle" | "working" | "done" | "error";
export type SteamFolderStatus = "idle" | "checking" | "ok" | "missing";

interface SteamProgressEvent {
  done: boolean;
  message: string;
}

export function shouldApplySteamRefresh(
  reqId: number,
  currentReqId: number,
  working: boolean,
  closing: boolean,
): boolean {
  return reqId === currentReqId && !working && !closing;
}

export function canApplySteamPatch(
  status: SteamPatchStatus,
  running: boolean | null,
  steamPath: string,
  folderStatus: SteamFolderStatus,
): boolean {
  return (
    status !== "working" &&
    running === false &&
    Boolean(steamPath) &&
    folderStatus === "ok"
  );
}

export function useSteamPatch() {
  const [steamPath, setSteamPath] = useState("");
  const [folderStatus, setFolderStatus] = useState<SteamFolderStatus>("idle");
  const [running, setRunning] = useState<boolean | null>(null);
  const [status, setStatus] = useState<SteamPatchStatus>("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsAdmin, setNeedsAdmin] = useState(false);
  const [closing, setClosing] = useState(false);

  const workingRef = useRef(false);
  const closingRef = useRef(false);
  const refreshIdRef = useRef(0);

  useEffect(() => {
    const off = EventsOn("steam:progress", (p: SteamProgressEvent) => {
      if (workingRef.current) setMessage(p.message);
    });
    return () => off();
  }, []);

  useEffect(() => {
    if (!steamPath) {
      setFolderStatus("idle");
      return;
    }
    let cancelled = false;
    setFolderStatus("checking");
    VerifyGameFile(steamPath, "steam.exe")
      .then(() => {
        if (!cancelled) setFolderStatus("ok");
      })
      .catch(() => {
        if (!cancelled) setFolderStatus("missing");
      });
    return () => {
      cancelled = true;
    };
  }, [steamPath]);

  const refresh = useCallback(async () => {
    if (workingRef.current || closingRef.current) return;
    const reqId = ++refreshIdRef.current;
    try {
      const [path, isRunning] = await Promise.all([
        DetectSteamPath(),
        IsSteamRunning(),
      ]);
      if (
        !shouldApplySteamRefresh(
          reqId,
          refreshIdRef.current,
          workingRef.current,
          closingRef.current,
        )
      ) {
        return;
      }
      setSteamPath((prev) => prev || path);
      setRunning(isRunning);
    } catch (e) {
      console.error("steam detect failed", e);
    }
  }, []);

  const pickFolder = useCallback(async () => {
    if (workingRef.current) return;
    try {
      const p = await ChooseFolder();
      if (p && !workingRef.current) {
        setSteamPath(p);
        setError(null);
        setNeedsAdmin(false);
        setStatus((prev) => (prev === "working" ? prev : "idle"));
      }
    } catch (e) {
      console.error("folder pick failed", e);
    }
  }, []);

  const apply = useCallback(async () => {
    if (workingRef.current || !steamPath || folderStatus !== "ok") return;
    refreshIdRef.current++;
    workingRef.current = true;
    setStatus("working");
    setError(null);
    setNeedsAdmin(false);
    setMessage("Starting…");
    try {
      await ApplySteamPatch(steamPath);
      setMessage("All set — you can reopen Steam now.");
      setStatus("done");
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      if (msg.includes("NEEDS_ADMIN")) {
        setNeedsAdmin(true);
        setError("Administrator rights are required to patch Steam.");
      } else {
        setError(msg);
      }
      setStatus("error");
    } finally {
      workingRef.current = false;
      try {
        setRunning(await IsSteamRunning());
      } catch {
        /* ignore */
      }
    }
  }, [steamPath, folderStatus]);

  const closeSteam = useCallback(async () => {
    if (closingRef.current || workingRef.current) return;
    refreshIdRef.current++;
    closingRef.current = true;
    setClosing(true);
    setError(null);
    try {
      await CloseSteam();
      setRunning(await IsSteamRunning());
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      setError(`Failed to close Steam: ${msg}`);
    } finally {
      closingRef.current = false;
      setClosing(false);
    }
  }, []);

  const restartAsAdmin = useCallback(async () => {
    try {
      await RelaunchAsAdmin();
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    }
  }, []);

  return {
    steamPath,
    folderStatus,
    running,
    status,
    message,
    error,
    needsAdmin,
    closing,
    refresh,
    pickFolder,
    apply,
    closeSteam,
    restartAsAdmin,
  };
}

export type SteamPatchState = ReturnType<typeof useSteamPatch>;
