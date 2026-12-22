import { describe, it, expect } from "vitest";
import { isInstalledInFolder } from "./useInstalled";

describe("isInstalledInFolder", () => {
  it("matches plain mod files and Minecraft instance dirs regardless of case or slash", () => {
    expect(
      isInstalledInFolder(
        "C:\\Users\\ren\\Mods\\menu.zip",
        "c:/users/ren/mods/",
      ),
    ).toBe(true);
    expect(
      isInstalledInFolder(
        "C:\\AppData\\PrismLauncher\\instances\\RLCraft",
        "C:\\AppData\\PrismLauncher\\instances",
      ),
    ).toBe(true);
    expect(isInstalledInFolder("C:\\menu.zip", "c:/")).toBe(true);
    // Legacy folder-only record exact match
    expect(isInstalledInFolder("C:\\Mods\\", "c:/mods")).toBe(true);
  });

  it("matches nested extracted mod paths inside the game folder", () => {
    expect(
      isInstalledInFolder("D:\\Games\\GTFO\\BepInEx", "D:\\Games\\GTFO"),
    ).toBe(true);
    expect(
      isInstalledInFolder(
        "D:\\Games\\GTFO\\BepInEx\\plugins\\GTFO.LobbyExpansion.dll",
        "D:\\Games\\GTFO",
      ),
    ).toBe(true);
    expect(
      isInstalledInFolder(
        "d:/games/gtfo/bepinex/plugins/GTFO.LobbyExpansion.dll",
        "D:\\Games\\GTFO\\",
      ),
    ).toBe(true);
  });

  it("rejects other folders, sibling prefixes, and empty inputs", () => {
    expect(isInstalledInFolder("C:\\Mods2\\menu.zip", "C:\\Mods")).toBe(false);
    expect(
      isInstalledInFolder("D:\\Games\\GTFO2\\BepInEx", "D:\\Games\\GTFO"),
    ).toBe(false);
    expect(isInstalledInFolder(undefined, "C:\\Mods")).toBe(false);
    expect(isInstalledInFolder("C:\\Mods\\menu.zip", "")).toBe(false);
  });
});
