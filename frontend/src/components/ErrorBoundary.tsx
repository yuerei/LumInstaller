import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatUserError } from "@/lib/errors";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("LumInstaller uncaught error:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const friendly = formatUserError(error);
    const detail = error.stack || friendly.detail || error.message;

    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-xl">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <h1 className="font-heading text-base font-semibold">
                Something went wrong
              </h1>
              <p className="text-sm text-muted-foreground">
                LumInstaller ran into an unexpected error. Reloading usually
                clears it up.
              </p>
            </div>
          </div>

          {detail && (
            <details className="mt-4 rounded-lg border border-border bg-background/70 px-3 py-2">
              <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
                Technical details
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground select-text">
                {detail}
              </pre>
            </details>
          )}

          <div className="mt-5 flex justify-end">
            <Button
              variant="brand"
              onClick={() => window.location.reload()}
            >
              <RotateCw className="size-3.5" aria-hidden="true" />
              Reload LumInstaller
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
