import { describe, it, expect } from "vitest";
import { deriveModCardFlags, getModCardActionLabel } from "./ModCard";
import type { Mod } from "@/data/catalog";
import type { DownloadState } from "@/hooks/useDownloads";
import type { InstalledMod } from "@/hooks/useInstalled";

const gtfoMod: Mod = {
  id: "bepinexpack-gtfo",
  name: "BepInExPack GTFO",
  game: "GTFO",
  description: "BepInEx pack",
  size: 100,
  filename: "BepInEx.zip",
  url: "https://example.com/bepinex.zip",
  version: "3.2.4",
  extractTo: ".",
  requireFile: "GTFO.exe",
};

describe("deriveModCardFlags", () => {
  it("hides stale error when the user switches to a different game folder", () => {
    const state: DownloadState = {
      status: "error",
      percent: 0,
      downloaded: 0,
      total: 0,
      speedBps: 0,
      etaSeconds: 0,
      folder: "D:\\WrongFolder",
      error: "GTFO.exe not found",
    };

    expect(
      deriveModCardFlags(gtfoMod, state, undefined, "D:\\WrongFolder").error,
    ).toBe(true);
    expect(
      deriveModCardFlags(gtfoMod, state, undefined, "D:\\Games\\GTFO").error,
    ).toBe(false);
  });

  it("requires exact folder match for sessionDone (does not match parent folder)", () => {
    const state: DownloadState = {
      status: "done",
      percent: 100,
      downloaded: 100,
      total: 100,
      speedBps: 0,
      etaSeconds: 0,
      folder: "D:\\Games\\GTFO",
    };

    expect(
      deriveModCardFlags(gtfoMod, state, undefined, "d:/games/gtfo/").sessionDone,
    ).toBe(true);
    expect(
      deriveModCardFlags(gtfoMod, state, undefined, "D:\\Games").sessionDone,
    ).toBe(false);
  });

  it("flags updateAvailable when installed version differs and not sessionDone", () => {
    const rec: InstalledMod = {
      id: "bepinexpack-gtfo",
      name: "BepInExPack GTFO",
      game: "GTFO",
      version: "3.2.0",
      loader: "",
      minecraft: "",
      instanceName: "",
      path: "D:\\Games\\GTFO\\BepInEx",
      installedAt: "2026-01-01T00:00:00Z",
    };
    const flags = deriveModCardFlags(gtfoMod, undefined, rec, "D:\\Games\\GTFO");
    expect(flags.isInstalled).toBe(true);
    expect(flags.updateAvailable).toBe(true);
  });
});

describe("getModCardActionLabel", () => {
  it("shows chained prerequisite label when dependencies are missing", () => {
    expect(
      getModCardActionLabel({
        downloading: false,
        extracting: false,
        updateAvailable: false,
        isInstalled: false,
        error: false,
        missingRequires: ["BepInExPack GTFO"],
      }),
    ).toBe("Install (+ BepInExPack GTFO)");
  });

  it("returns expected labels for idle, update, reinstall, retry, and busy states", () => {
    expect(
      getModCardActionLabel({
        downloading: false,
        extracting: false,
        updateAvailable: false,
        isInstalled: false,
        error: false,
        missingRequires: [],
      }),
    ).toBe("Install");
    expect(
      getModCardActionLabel({
        downloading: false,
        extracting: false,
        updateAvailable: true,
        isInstalled: true,
        error: false,
        missingRequires: [],
      }),
    ).toBe("Update");
    expect(
      getModCardActionLabel({
        downloading: false,
        extracting: false,
        updateAvailable: false,
        isInstalled: true,
        error: false,
        missingRequires: [],
      }),
    ).toBe("Reinstall");
    expect(
      getModCardActionLabel({
        downloading: false,
        extracting: false,
        updateAvailable: false,
        isInstalled: false,
        error: true,
        missingRequires: [],
      }),
    ).toBe("Retry");
    expect(
      getModCardActionLabel({
        downloading: true,
        extracting: false,
        updateAvailable: false,
        isInstalled: false,
        error: false,
        missingRequires: [],
      }),
    ).toBe("Downloading…");
  });
});
