import { useState } from "react";
import {
  Download as DownloadIcon,
  ExternalLink,
  Palette,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PrismLauncherPatch } from "@/components/PrismLauncherPatch";
import { BrowserOpenURL } from "../../wailsjs/runtime/runtime";

// Direct Windows installer for the latest Ely PrismLauncher (PineconeMC) build.
const ELY_PRISM_URL =
  "https://github.com/ElyPrismLauncher/Launcher/releases/download/11.1.1/PineconeMC-Windows-MSVC-Setup-11.1.1.exe";

type Launcher = "prism" | "ely";

const launchers: { id: Launcher; label: string }[] = [
  { id: "prism", label: "PrismLauncher" },
  { id: "ely", label: "Ely PrismLauncher" },
];

export function MinecraftPatch() {
  const [launcher, setLauncher] = useState<Launcher>("prism");

  function onTabKeyDown(e: React.KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next =
      launchers[(idx + (e.key === "ArrowRight" ? 1 : -1) + launchers.length) % launchers.length];
    setLauncher(next.id);
    document.getElementById(`launcher-tab-${next.id}`)?.focus();
  }

  return (
    <div className="max-w-2xl space-y-5">
      {/* Launcher selector */}
      <div
        role="tablist"
        aria-label="Minecraft launcher"
        className="inline-flex rounded-lg border border-border bg-card p-1"
      >
        {launchers.map((l, idx) => (
          <button
            key={l.id}
            id={`launcher-tab-${l.id}`}
            type="button"
            role="tab"
            aria-selected={launcher === l.id}
            aria-controls={`launcher-panel-${l.id}`}
            tabIndex={launcher === l.id ? 0 : -1}
            onClick={() => setLauncher(l.id)}
            onKeyDown={(e) => onTabKeyDown(e, idx)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              launcher === l.id
                ? "bg-brand/15 text-brand"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>

      <div
        id={`launcher-panel-${launcher}`}
        role="tabpanel"
        aria-labelledby={`launcher-tab-${launcher}`}
      >
        {launcher === "prism" ? (
          <PrismLauncherPatch />
        ) : (
          <Card>
            <CardHeader>
              <div className="flex items-start gap-3">
                <div className="flex items-center justify-center size-10 rounded-lg bg-brand/15 text-brand shrink-0">
                  <Palette className="size-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <CardTitle className="text-base">Ely PrismLauncher</CardTitle>
                  <CardDescription>
                    Alternative launcher with custom skins — requires an Ely.by
                    account.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>

            <CardContent>
              <Button
                variant="brand"
                size="default"
                onClick={() => BrowserOpenURL(ELY_PRISM_URL)}
              >
                <DownloadIcon className="size-4" />
                Download Ely PrismLauncher
                <ExternalLink className="size-3.5 opacity-70" />
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
