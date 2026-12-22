import { lazy, type ComponentType, type ReactNode } from "react";
import { Blocks, ShieldCheck } from "lucide-react";
import type { SteamPatchState } from "@/hooks/useSteamPatch";

// Patch pages are lazy-loaded: they're behind the Patch tab and pull in the
// dialog/base-ui weight, so they shouldn't be in the initial bundle.
const MinecraftPatch = lazy(() =>
  import("@/components/MinecraftPatch").then((m) => ({
    default: m.MinecraftPatch,
  })),
);
const SteamPatch = lazy(() =>
  import("@/components/SteamPatch").then((m) => ({ default: m.SteamPatch })),
);

export interface PatchPageProps {
  steam: SteamPatchState;
}

export interface PatchDef {
  /** Stable id used for routing/selection. */
  id: string;
  /** Title shown on the patch card and page header. */
  title: string;
  /** Short description shown on the patch card. */
  description: string;
  /** Icon shown on the patch card. */
  icon: ReactNode;
  /** The page component rendered when this patch is opened. */
  page: ComponentType<PatchPageProps>;
}

// Add new patches here — each becomes a card on the Patch tab with its own page.
export const patches: PatchDef[] = [
  {
    id: "minecraft",
    title: "Minecraft",
    description: "Install PrismLauncher and set up your offline nickname.",
    icon: <Blocks className="size-6" />,
    page: MinecraftPatch,
  },
  {
    id: "steam",
    title: "Steam",
    description:
      "Unlocks Steam Family Sharing limits so friends can play shared games together.",
    icon: <ShieldCheck className="size-6" />,
    page: SteamPatch,
  },
];
