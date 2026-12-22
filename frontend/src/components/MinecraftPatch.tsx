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

  return (
    <div className="max-w-2xl space-y-5">
      {/* Launcher selector */}
      <div className="inline-flex rounded-lg border border-border bg-card p-1">
        {launchers.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setLauncher(l.id)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              launcher === l.id
                ? "bg-brand/15 text-brand"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {l.label}
          </button>
        ))}
      </div>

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
                  Customizable skin but need to Sign In.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            <Button
              variant="brand"
              size="sm"
              onClick={() => BrowserOpenURL(ELY_PRISM_URL)}
            >
              <DownloadIcon className="size-4 mr-1" />
              Download Ely PrismLauncher
              <ExternalLink className="size-3.5 ml-1 opacity-70" />
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
