import { useEffect, useState, useRef } from "react";
import {
  Download as DownloadIcon,
  ExternalLink,
  Check,
  Loader2,
  AlertCircle,
  Wrench,
  RefreshCw,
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
import { formatUserError } from "@/lib/errors";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";
import {
  IsPrismLauncherInstalled,
  PatchPrismAccount,
} from "../../wailsjs/go/main/App";

const PRISM_URL =
  "https://github.com/PrismLauncher/PrismLauncher/releases/download/9.3/PrismLauncher-Windows-MSVC-Setup-9.3.exe";

const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

type PatchStatus = "idle" | "patching" | "done" | "error";

export function PrismLauncherPatch() {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [username, setUsername] = useState("");
  const [status, setStatus] = useState<PatchStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const patchingRef = useRef(false);

  async function checkInstalled() {
    try {
      const result = await IsPrismLauncherInstalled();
      setInstalled(result);
    } catch (e) {
      console.error("prism check failed", e);
      setInstalled(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await IsPrismLauncherInstalled();
        if (!cancelled) setInstalled(result);
      } catch (e) {
        console.error("prism check failed", e);
        if (!cancelled) setInstalled(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const trimmedUsername = username.trim();
  const isValidUsername = USERNAME_RE.test(trimmedUsername);
  const showInvalidHint = trimmedUsername.length > 0 && !isValidUsername;

  async function patch() {
    if (!isValidUsername || patchingRef.current) return;
    patchingRef.current = true;
    setStatus("patching");
    setError(null);
    try {
      await PatchPrismAccount(trimmedUsername);
      setStatus("done");
    } catch (e) {
      console.error("patch failed", e);
      setError(String(e instanceof Error ? e.message : e));
      setStatus("error");
    } finally {
      patchingRef.current = false;
    }
  }

  const patching = status === "patching";
  const done = status === "done";
  const formattedError =
    status === "error" ? formatUserError(error ?? "Patch failed") : null;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="flex items-center justify-center size-10 rounded-lg bg-brand/15 text-brand shrink-0">
              <Wrench className="size-5" />
            </div>
            <div className="flex-1 min-w-0">
              <CardTitle className="text-base">PrismLauncher</CardTitle>
              <CardDescription>
                Open-source, multi-instance Minecraft launcher.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {/* Install status */}
          <div className="flex items-center justify-between gap-3">
            <div role="status" aria-live="polite" className="text-sm">
              {installed === null ? (
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Checking installation…
                </span>
              ) : installed ? (
                <span className="flex items-center gap-1.5 text-success">
                  <Check className="size-3.5" />
                  Installed
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-warning">
                  <AlertCircle className="size-3.5" />
                  Not installed
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={checkInstalled}
                disabled={patching}
                title="Re-check installation"
                aria-label="Re-check PrismLauncher installation"
              >
                <RefreshCw className="size-4" />
              </Button>
              {installed ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => BrowserOpenURL(PRISM_URL)}
                >
                  <DownloadIcon className="size-4" />
                  Download installer
                  <ExternalLink className="size-3.5 opacity-70" />
                </Button>
              ) : (
                <Button
                  variant={installed === false ? "brand" : "outline"}
                  size={installed === false ? "default" : "sm"}
                  onClick={() => BrowserOpenURL(PRISM_URL)}
                >
                  <DownloadIcon className="size-4" />
                  Install PrismLauncher
                  <ExternalLink className="size-3.5 opacity-70" />
                </Button>
              )}
            </div>
          </div>

          {!installed && installed !== null && (
            <p className="text-xs text-muted-foreground">
              Install PrismLauncher first, then re-check to enable patching.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Patch section — only shown when installed */}
      {installed && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Patch offline account</CardTitle>
            <CardDescription>
              Saves your offline Minecraft nickname to PrismLauncher.
            </CardDescription>
            <p className="text-xs text-muted-foreground">
              Updates{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">
                accounts.json
              </code>{" "}
              automatically and backs it up to{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs">
                accounts.json.bak
              </code>{" "}
              first.
            </p>
          </CardHeader>

          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!patching && isValidUsername) setConfirmOpen(true);
              }}
              className="space-y-3"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="prism-username"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Username
                </label>
                <input
                  id="prism-username"
                  type="text"
                  value={username}
                  disabled={patching}
                  aria-invalid={showInvalidHint || undefined}
                  aria-describedby={
                    showInvalidHint ? "prism-username-hint" : undefined
                  }
                  onChange={(e) => {
                    if (patching) return;
                    setUsername(e.target.value);
                    if (status !== "idle") setStatus("idle");
                  }}
                  placeholder="e.g. Alex"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/30 aria-invalid:border-destructive disabled:opacity-50"
                />
                {showInvalidHint && (
                  <p id="prism-username-hint" className="text-xs text-warning">
                    Use 3–16 characters: letters, numbers, and underscores only.
                  </p>
                )}
              </div>

              {formattedError && (
                <div
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive select-text cursor-text"
                >
                  <div className="flex items-start gap-1.5">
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
                </div>
              )}

              {done && (
                <p
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-1.5 text-xs text-success"
                >
                  <Check className="size-3.5 shrink-0" />
                  Nickname saved! Open PrismLauncher to play.
                </p>
              )}

              <Button
                type="submit"
                className="w-full"
                size="default"
                disabled={patching || !isValidUsername}
                variant={done ? "outline" : "brand"}
              >
                {patching ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Patching…
                  </>
                ) : done ? (
                  <>
                    <Check className="size-4 text-success" />
                    Patched
                  </>
                ) : (
                  <>
                    <Wrench className="size-4" />
                    Patch
                  </>
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Patch PrismLauncher accounts?</AlertDialogTitle>
            <AlertDialogDescription>
              This will update{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">
                %appdata%\PrismLauncher\accounts.json
              </code>{" "}
              for{" "}
              <span className="font-medium text-foreground">
                {trimmedUsername}
              </span>
              . Any existing file will be backed up to{" "}
              <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">
                accounts.json.bak
              </code>{" "}
              first. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmOpen(false)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmOpen(false);
                patch();
              }}
            >
              Patch
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
