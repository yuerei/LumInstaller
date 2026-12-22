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

  it("rejects other folders, sibling prefixes, nested subfolders, and empty inputs", () => {
    expect(isInstalledInFolder("C:\\Mods2\\menu.zip", "C:\\Mods")).toBe(false);
    expect(
      isInstalledInFolder("C:\\Mods\\Sub\\menu.zip", "C:\\Mods"),
    ).toBe(false);
    expect(isInstalledInFolder(undefined, "C:\\Mods")).toBe(false);
    expect(isInstalledInFolder("C:\\Mods\\menu.zip", "")).toBe(false);
  });
});
