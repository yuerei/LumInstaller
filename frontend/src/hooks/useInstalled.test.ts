import { describe, it, expect } from "vitest";
import {
  getMissingRequires,
  isInstalledInFolder,
  type InstalledMod,
} from "./useInstalled";
import type { Mod } from "@/data/catalog";
import type { DownloadState } from "./useDownloads";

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

describe("getMissingRequires", () => {
  const bepinex: Mod = {
    id: "bepinexpack-gtfo",
    name: "BepInExPack GTFO",
    game: "GTFO",
    description: "",
    size: 100,
    filename: "BepInEx.zip",
    url: "https://example.com/bepinex.zip",
  };
  const lobby: Mod = {
    id: "gtfo-lobby-expansion",
    name: "LobbyExpansion",
    game: "GTFO",
    description: "",
    size: 100,
    filename: "Lobby.zip",
    url: "https://example.com/lobby.zip",
    requires: ["bepinexpack-gtfo"],
  };
  const modsById: Record<string, Mod> = {
    [bepinex.id]: bepinex,
    [lobby.id]: lobby,
  };

  const makeInstalled = (id: string, path: string): InstalledMod => ({
    id,
    name: modsById[id]?.name ?? id,
    game: "GTFO",
    version: "3.2.4",
    loader: "",
    minecraft: "",
    instanceName: "",
    path,
    installedAt: "2026-12-22T00:00:00Z",
  });

  const makeDone = (folder?: string): DownloadState => ({
    status: "done",
    percent: 100,
    downloaded: 100,
    total: 100,
    speedBps: 0,
    etaSeconds: 0,
    folder,
  });

  it("returns empty array when mod has no requires", () => {
    expect(
      getMissingRequires(bepinex, modsById, "D:\\Games\\GTFO", {}, {}),
    ).toEqual([]);
  });

  it("returns missing dependency display names (falling back to id)", () => {
    expect(
      getMissingRequires(lobby, modsById, "D:\\Games\\GTFO", {}, {}),
    ).toEqual(["BepInExPack GTFO"]);

    const withUnknown: Mod = {
      ...lobby,
      requires: ["bepinexpack-gtfo", "unknown-dep"],
    };
    expect(
      getMissingRequires(withUnknown, modsById, "D:\\Games\\GTFO", {}, {}),
    ).toEqual(["BepInExPack GTFO", "unknown-dep"]);
  });

  it("is satisfied when required mod is persisted in the same folder", () => {
    const installed = {
      [bepinex.id]: makeInstalled(bepinex.id, "D:\\Games\\GTFO\\BepInEx"),
    };
    expect(
      getMissingRequires(lobby, modsById, "d:/games/gtfo/", installed, {}),
    ).toEqual([]);
  });

  it("stays missing when required mod is only installed in a different folder", () => {
    const installed = {
      [bepinex.id]: makeInstalled(bepinex.id, "E:\\Other\\GTFO\\BepInEx"),
    };
    expect(
      getMissingRequires(lobby, modsById, "D:\\Games\\GTFO", installed, {}),
    ).toEqual(["BepInExPack GTFO"]);
  });

  it("is satisfied when required mod freshly finished downloading into the same folder", () => {
    expect(
      getMissingRequires(
        lobby,
        modsById,
        "D:\\Games\\GTFO",
        {},
        { [bepinex.id]: makeDone("d:/games/gtfo/") },
      ),
    ).toEqual([]);

    // Different folder or missing folder does not satisfy
    expect(
      getMissingRequires(
        lobby,
        modsById,
        "D:\\Games\\GTFO",
        {},
        { [bepinex.id]: makeDone("E:\\Other\\GTFO") },
      ),
    ).toEqual(["BepInExPack GTFO"]);
    expect(
      getMissingRequires(
        lobby,
        modsById,
        undefined,
        {},
        { [bepinex.id]: makeDone("D:\\Games\\GTFO") },
      ),
    ).toEqual(["BepInExPack GTFO"]);
  });
});
