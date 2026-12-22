import { describe, it, expect } from "vitest";
import {
  isExtractedZipMod,
  isMinecraftPack,
  loaderLabel,
  type Mod,
} from "./catalog";

const baseMod: Mod = {
  id: "rlcraft",
  name: "RLCraft",
  game: "Minecraft",
  description: "Hardcore modpack",
  size: 1024,
  filename: "rlcraft.zip",
  url: "https://example.com/rlcraft.zip",
  minecraft: "1.12.2",
};

describe("isMinecraftPack", () => {
  it("returns true for Minecraft zip with a target Minecraft version", () => {
    expect(isMinecraftPack(baseMod)).toBe(true);
    expect(
      isMinecraftPack({
        ...baseMod,
        game: "MINECRAFT",
        filename: "Pack.ZIP",
      }),
    ).toBe(true);
  });

  it("returns false for non-Minecraft games, missing mc version, or non-zip files", () => {
    expect(isMinecraftPack({ ...baseMod, game: "GTA V" })).toBe(false);
    expect(isMinecraftPack({ ...baseMod, minecraft: undefined })).toBe(false);
    expect(isMinecraftPack({ ...baseMod, filename: "mod.jar" })).toBe(false);
    expect(isMinecraftPack({ ...baseMod, filename: "" })).toBe(false);
  });
});

describe("isExtractedZipMod", () => {
  const gtfoMod: Mod = {
    id: "bepinexpack-gtfo",
    name: "BepInExPack GTFO",
    game: "GTFO",
    description: "BepInEx pack for GTFO.",
    size: 1024,
    filename: "BepInEx-BepInExPack_GTFO-3.2.4.zip",
    url: "https://example.com/bepinex.zip",
    extractTo: ".",
    extractSubdir: "BepInExPack_GTFO",
  };

  it("returns true for zip mods with extractTo set", () => {
    expect(isExtractedZipMod(gtfoMod)).toBe(true);
    expect(
      isExtractedZipMod({
        ...gtfoMod,
        filename: "Plugin.ZIP",
        extractTo: "BepInEx/plugins",
        extractSubdir: undefined,
      }),
    ).toBe(true);
  });

  it("returns false when extractTo is missing/empty or file is not a zip", () => {
    expect(isExtractedZipMod({ ...gtfoMod, extractTo: undefined })).toBe(false);
    expect(isExtractedZipMod({ ...gtfoMod, extractTo: "" })).toBe(false);
    expect(isExtractedZipMod({ ...gtfoMod, filename: "plugin.dll" })).toBe(
      false,
    );
    expect(isExtractedZipMod({ ...gtfoMod, filename: "" })).toBe(false);
  });
});

describe("loaderLabel", () => {
  it("defaults to Forge and maps fabric to Fabric", () => {
    expect(loaderLabel(baseMod)).toBe("Forge");
    expect(loaderLabel({ ...baseMod, loader: "forge" })).toBe("Forge");
    expect(loaderLabel({ ...baseMod, loader: "fabric" })).toBe("Fabric");
  });
});
