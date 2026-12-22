import { Suspense } from "react";
import { ChevronLeft, Loader2 } from "lucide-react";
import { NavCard } from "@/components/NavCard";
import { patches, type PatchDef } from "@/data/patches";
import type { SteamPatchState } from "@/hooks/useSteamPatch";

export function PatchView({
  activePatch,
  steam,
  onSelect,
  onBack,
}: {
  activePatch: PatchDef | null;
  steam: SteamPatchState;
  onSelect: (id: string) => void;
  onBack: () => void;
}) {
  if (activePatch) {
    const Page = activePatch.page;
    return (
      <div>
        <button
          type="button"
          onClick={onBack}
          className="mb-5 flex items-center gap-1 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand"
        >
          <ChevronLeft className="size-4" />
          Back to patches
        </button>
        <Suspense
          fallback={
            <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-brand" />
              Loading…
            </div>
          }
        >
          <Page steam={steam} />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {patches.map((patch) => (
        <NavCard
          key={patch.id}
          title={patch.title}
          description={patch.description}
          icon={patch.icon}
          onClick={() => onSelect(patch.id)}
        />
      ))}
    </div>
  );
}
