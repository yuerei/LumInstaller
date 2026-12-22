import {
  ArrowUpCircle,
  ExternalLink,
  X,
  Download,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatUserError } from "@/lib/errors";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import type {
  AppUpdateProgress,
  UpdateInfo,
  UpdateStatus,
} from "@/hooks/useUpdate";

export function UpdateBanner({
  update,
  status,
  progress,
  error,
  canSelfUpdate,
  onUpdate,
  onDismiss,
}: {
  update: UpdateInfo;
  status: UpdateStatus;
  progress: AppUpdateProgress | null;
  error: string | null;
  canSelfUpdate: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  const updating = status === "updating";
  const safeReleaseUrl = update.url.startsWith("https://") ? update.url : null;
  const formattedError =
    status === "error" ? formatUserError(error ?? "Update failed.") : null;

  return (
    <div className="w-full rounded-lg border border-brand/25 bg-brand/10 p-3">
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <ArrowUpCircle
              aria-hidden="true"
              className="size-3.5 shrink-0 text-brand"
            />
            <span>Update available</span>
          </div>
          <p className="mt-0.5 truncate font-mono text-xs tabular-nums text-muted-foreground">
            v{update.current} → v{update.latest}
          </p>
        </div>

        {!updating && (
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onDismiss}
            title="Dismiss"
            aria-label="Dismiss update notification"
            className="-mr-1 -mt-1 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>

      {updating && progress && progress.percent > 0 && progress.percent < 100 && (
        <Progress
          value={progress.percent}
          aria-label={`Updating to v${update.latest}`}
          className="mt-2 h-1"
        />
      )}

      {formattedError && (
        <div
          role="alert"
          className="mt-2 space-y-1 text-xs text-destructive select-text cursor-text"
        >
          <div className="flex items-start gap-1.5">
            <AlertCircle
              aria-hidden="true"
              className="mt-0.5 size-3.5 shrink-0"
            />
            <span className="min-w-0 break-words">
              {formattedError.summary}
            </span>
          </div>
          {formattedError.detail && (
            <details className="pl-5 text-muted-foreground">
              <summary className="cursor-pointer select-none hover:text-foreground">
                Details
              </summary>
              <p className="mt-1 break-all font-mono text-xs text-destructive/90 select-text cursor-text">
                {formattedError.detail}
              </p>
            </details>
          )}
        </div>
      )}

      {(canSelfUpdate || safeReleaseUrl) && (
        <div className="mt-2.5 flex flex-col gap-1.5">
          {canSelfUpdate && (
            <Button
              variant="brand"
              size="sm"
              className="w-full"
              onClick={onUpdate}
              disabled={updating}
            >
              {updating ? (
                <>
                  <Loader2 className="animate-spin" />
                  <span className="truncate">
                    {progress?.message ?? "Updating…"}
                  </span>
                </>
              ) : (
                <>
                  <Download />
                  Update now
                </>
              )}
            </Button>
          )}

          {safeReleaseUrl && (
            <Button
              variant={canSelfUpdate ? "outline" : "brand"}
              size="sm"
              className="w-full"
              onClick={() => BrowserOpenURL(safeReleaseUrl)}
              disabled={updating}
            >
              <ExternalLink />
              View release
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
