import { useEffect, useState, useCallback, useRef } from "react";
import {
  CheckForUpdate,
  Version,
  ApplyAppUpdate,
} from "../../wailsjs/go/main/App";
import type { main } from "../../wailsjs/go/models";
import { EventsOn } from "../../wailsjs/runtime/runtime";

export type UpdateInfo = main.UpdateInfo;

export interface AppUpdateProgress {
  percent: number;
  done: boolean;
  message: string;
}

export type UpdateStatus = "idle" | "updating" | "error";

export function useUpdate() {
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [version, setVersion] = useState<string>("");
  const [dismissed, setDismissed] = useState(false);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [progress, setProgress] = useState<AppUpdateProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const applyingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const v = await Version();
        if (!cancelled) setVersion(v);
      } catch {
        /* non-fatal */
      }
      try {
        const info = await CheckForUpdate();
        if (!cancelled && info?.available) setUpdate(info);
      } catch {
        // Update checks are best-effort; silently ignore failures.
      }
    })();

    const off = EventsOn("appupdate:progress", (p: AppUpdateProgress) => {
      setProgress(p);
    });

    return () => {
      cancelled = true;
      off();
    };
  }, []);

  // Download + verify + swap + relaunch. On success the app quits (the helper
  // relaunches the new version), so this promise typically doesn't resolve.
  const applyUpdate = useCallback(async () => {
    if (applyingRef.current || !update?.exeUrl || !update?.sha256Url) return;
    applyingRef.current = true;
    setStatus("updating");
    setError(null);
    setProgress({ percent: 0, done: false, message: "Starting…" });
    try {
      await ApplyAppUpdate(update.exeUrl, update.sha256Url);
    } catch (e) {
      applyingRef.current = false;
      setError(String(e instanceof Error ? e.message : e));
      setStatus("error");
    }
  }, [update]);

  return {
    version,
    update: dismissed ? null : update,
    dismiss: () => setDismissed(true),
    status,
    progress,
    error,
    applyUpdate,
    canSelfUpdate: Boolean(update?.exeUrl && update?.sha256Url),
  };
}
