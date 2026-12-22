import { useEffect, useState } from "react";
import {
  Gamepad2,
  Check,
  Loader2,
  AlertCircle,
  FolderOpen,
  RefreshCw,
  TriangleAlert,
  ShieldAlert,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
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
import type { SteamPatchState } from "@/hooks/useSteamPatch";

export function SteamPatch({ steam }: { steam: SteamPatchState }) {
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const {
    steamPath,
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

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className="max-w-2xl space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="flex items-center justify-center size-10 rounded-lg bg-brand/15 text-brand shrink-0">
              <Gamepad2 className="size-5" />
            </div>
            <div className="flex-1 min-w-0">
              <CardTitle className="text-base">Steam</CardTitle>
              <CardDescription>Patches family limitation.</CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Steam folder */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">
              Steam folder
            </label>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate rounded-lg border border-border bg-background px-3 py-2 text-xs">
                {steamPath || "Detecting…"}
              </code>
              <Button
                variant="outline"
                size="sm"
                onClick={pickFolder}
                disabled={working}
                className="shrink-0"
              >
                <FolderOpen className="size-4 mr-1" />
                Change
              </Button>
            </div>
          </div>

          {/* Steam-running status */}
          {running === null ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              Checking Steam status…
            </p>
          ) : running ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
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
                    <Loader2 className="size-3.5 mr-1 animate-spin" />
                  ) : null}
                  Close Steam for me
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={refresh}
                  disabled={working || closing}
                  title="Re-check"
                >
                  <RefreshCw className="size-3.5" />
                </Button>
              </div>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Check className="size-3.5 text-brand" />
              Steam is not running.
            </p>
          )}

          {working && (
            <p className="flex items-center gap-1.5 text-xs text-brand">
              <Loader2 className="size-3.5 animate-spin" />
              {message || "Working…"}
            </p>
          )}

          {done && (
            <p className="flex items-center gap-1.5 text-xs text-brand">
              <Check className="size-3.5" />
              {message || "Steam patch applied."}
            </p>
          )}

          {error && (
            <div className="rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 space-y-2">
              <p className="flex items-start gap-1.5 text-xs text-red-400">
                <AlertCircle className="size-3.5 shrink-0 mt-0.5" />
                {error}
              </p>
              {needsAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={restartAsAdmin}
                >
                  <ShieldAlert className="size-4 mr-1" />
                  Restart as administrator
                </Button>
              )}
            </div>
          )}

          <Button
            className="w-full"
            size="sm"
            disabled={working || done || running !== false || !steamPath}
            variant={done ? "outline" : "brand"}
            onClick={apply}
          >
            {working ? (
              <>
                <Loader2 className="size-4 mr-1 animate-spin" /> Patching…
              </>
            ) : done ? (
              <>
                <Check className="size-4 mr-1 text-brand" /> Patched
              </>
            ) : (
              <>
                <Gamepad2 className="size-4 mr-1" /> Patch Steam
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
