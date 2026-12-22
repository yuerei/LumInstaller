import { useEffect, useState } from "react";
import {
  ShieldCheck,
  Check,
  Loader2,
  AlertCircle,
  FolderOpen,
  RefreshCw,
  TriangleAlert,
  ShieldAlert,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { formatUserError } from "@/lib/errors";
import {
  canApplySteamPatch,
  type SteamPatchState,
} from "@/hooks/useSteamPatch";

export function SteamPatch({ steam }: { steam: SteamPatchState }) {
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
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
  } = steam;

  const working = status === "working";
  const done = status === "done";
  const canApply = canApplySteamPatch(status, running, steamPath, folderStatus);
  const formattedError = error ? formatUserError(error) : null;

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className="max-w-2xl space-y-4">
      <Card>
        <CardContent className="space-y-4">
          {/* Steam folder */}
          <div className="space-y-1.5">
            <label
              htmlFor="steam-folder"
              className="text-xs font-medium text-muted-foreground"
            >
              Steam folder
            </label>
            <div className="flex items-center gap-2">
              <input
                id="steam-folder"
                type="text"
                readOnly
                title={steamPath || undefined}
                value={steamPath || "Detecting…"}
                className="flex-1 min-w-0 truncate rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              />
              <Button
                variant="outline"
                size="sm"
                onClick={pickFolder}
                disabled={working}
                className="shrink-0"
              >
                <FolderOpen className="size-4" />
                Change
              </Button>
            </div>

            {folderStatus === "checking" && (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Loader2 className="size-3.5 animate-spin shrink-0" />
                Checking Steam folder…
              </p>
            )}
            {folderStatus === "ok" && (
              <p
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 text-xs text-muted-foreground"
              >
                <Check className="size-3.5 text-success shrink-0" />
                Found steam.exe in this folder.
              </p>
            )}
            {folderStatus === "missing" && (
              <p
                role="alert"
                className="flex items-start gap-1.5 text-xs text-warning"
              >
                <AlertCircle className="size-3.5 shrink-0 mt-0.5" />
                steam.exe not found in this folder. Pick your main Steam install
                folder (usually C:\Program Files (x86)\Steam).
              </p>
            )}
          </div>

          {/* Steam-running status */}
          {running === null ? (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Loader2 className="size-3.5 animate-spin" />
              Checking Steam status…
            </p>
          ) : running ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/15 px-3 py-2 text-xs text-warning"
            >
              <TriangleAlert className="size-4 shrink-0 mt-0.5" />
              <div className="flex-1">
                Steam is currently running. Close it completely before patching.
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => setConfirmCloseOpen(true)}
                  disabled={closing || working}
                >
                  {closing ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : null}
                  Close Steam for me
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={refresh}
                  disabled={working || closing}
                  title="Re-check"
                  aria-label="Re-check Steam status"
                >
                  <RefreshCw className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-muted-foreground"
            >
              <Check className="size-3.5 text-success" />
              Steam is not running.
            </p>
          )}

          {working && (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-brand"
            >
              <Loader2 className="size-3.5 animate-spin" />
              {message || "Working…"}
            </p>
          )}

          {done && (
            <p
              role="status"
              aria-live="polite"
              className="flex items-center gap-1.5 text-xs text-success"
            >
              <Check className="size-3.5 shrink-0" />
              {message || "All set — you can reopen Steam now."}
            </p>
          )}

          {formattedError && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 space-y-2"
            >
              <div className="flex items-start gap-1.5 text-xs text-destructive select-text cursor-text">
                <AlertCircle className="size-3.5 shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <p>{formattedError.summary}</p>
                  {formattedError.detail && (
                    <details className="text-muted-foreground">
                      <summary className="cursor-pointer select-none hover:text-foreground">
                        Technical details
                      </summary>
                      <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] select-text cursor-text">
                        {formattedError.detail}
                      </pre>
                    </details>
                  )}
                </div>
              </div>
              {needsAdmin && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs text-muted-foreground">
                    Windows will ask for administrator permission and restart
                    LumInstaller.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={restartAsAdmin}
                  >
                    <ShieldAlert className="size-4" />
                    Restart as administrator
                  </Button>
                </div>
              )}
            </div>
          )}

          <Button
            className="w-full"
            size="default"
            disabled={!canApply}
            variant={done ? "outline" : "brand"}
            onClick={apply}
          >
            {working ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Patching…
              </>
            ) : done ? (
              <>
                <RefreshCw className="size-4" />
                Re-apply patch
              </>
            ) : (
              <>
                <ShieldCheck className="size-4" />
                Patch Steam
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      <AlertDialog open={confirmCloseOpen} onOpenChange={setConfirmCloseOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Force-close Steam?</AlertDialogTitle>
            <AlertDialogDescription>
              This will force-close Steam and any running Steam games. Unsaved
              progress in running games may be lost. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmCloseOpen(false)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmCloseOpen(false);
                closeSteam();
              }}
            >
              Force close Steam
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
