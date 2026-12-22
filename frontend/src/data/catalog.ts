// Catalog schema — mirrors catalog.json served from the remote CDN and the
// Go `FetchCatalog` return value.

export interface Mod {
  id: string;
  name: string;
  game: string;
  description: string;
  /** Size in bytes. 0 / undefined means unknown. */
  size: number;
  /** Preferred output filename for the download. */
  filename: string;
  url: string;
  /** Optional expected SHA-256 hex digest verified after download. */
  sha256?: string;
  /** Mod version string, e.g. "2.9.3". */
  version?: string;

  // --- Minecraft modpack install metadata (optional) ---
  /** Minecraft version the pack targets, e.g. "1.12.2". */
  minecraft?: string;
  /** Mod loader: "forge" (default) or "fabric". */
  loader?: "forge" | "fabric";
  /** Forge version, e.g. "14.23.5.2860". */
  forge?: string;
  /** Fabric loader version, e.g. "0.16.9". */
  fabric?: string;
  /** PrismLauncher instance folder/display name, e.g. "RLCraft". */
  instanceName?: string;

  // --- Generic zip-mod extraction metadata (optional) ---
  /** Relative path under the game folder to extract into, e.g. "." or "BepInEx/plugins". */
  extractTo?: string;
  /** Optional subfolder inside the zip whose contents are extracted with prefix stripped. */
  extractSubdir?: string;
  /** Relative file path that must exist in the game folder before installing, e.g. "GTFO.exe". */
  requireFile?: string;
  /** Catalog mod IDs that must be installed in the same game folder before installing this mod. */
  requires?: string[];
}

export interface Catalog {
  version: number;
  updatedAt?: string;
  mods: Mod[];
}

/** Schema version this build understands. */
export const SUPPORTED_CATALOG_VERSION = 1;

/**
 * True when a mod entry is a Minecraft modpack zip that should be installed as
 * a PrismLauncher instance (requires a target Minecraft version).
 */
export function isMinecraftPack(mod: Mod): boolean {
  return (
    mod.game.toLowerCase() === "minecraft" &&
    Boolean(mod.minecraft) &&
    mod.filename.toLowerCase().endsWith(".zip")
  );
}

/**
 * True when a mod entry is a zip archive that should be extracted into the
 * game folder (under `mod.extractTo`).
 */
export function isExtractedZipMod(mod: Mod): boolean {
  return Boolean(mod.extractTo) && mod.filename.toLowerCase().endsWith(".zip");
}

/** Human-readable loader name for a modpack ("Forge" is the default). */
export function loaderLabel(mod: Mod): "Forge" | "Fabric" {
  return mod.loader === "fabric" ? "Fabric" : "Forge";
}

/**
 * Bundled fallback used only if the remote fetch fails AND there is no cached
 * copy on disk (e.g. first launch while offline). Keep this minimal.
 */
export const fallbackCatalog: Catalog = {
  version: 1,
  mods: [],
};
