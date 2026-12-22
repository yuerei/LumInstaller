import { describe, it, expect, vi } from "vitest";
import {
  applyDownloadProgress,
  applyInstallProgress,
  runModInstall,
  type DownloadState,
} from "./useDownloads";
import type { Mod } from "@/data/catalog";
import type { InstalledMod } from "./useInstalled";

const plainMod: Mod = {
  id: "gtav-menu",
  name: "Menu",
  game: "GTA V",
  description: "Mod menu",
  size: 2048,
  filename: "menu.zip",
  url: "https://example.com/menu.zip",
  version: "1.0.0",
};

const packMod: Mod = {
  id: "mc-pack",
  name: "Cool Pack",
  game: "Minecraft",
  description: "Pack",
  size: 4096,
  filename: "pack.zip",
  url: "https://example.com/pack.zip",
  version: "2.0.0",
  minecraft: "1.20.1",
  loader: "fabric",
  fabric: "0.16.9",
};

const extractedZipMod: Mod = {
  id: "bepinexpack-gtfo",
  name: "BepInExPack GTFO",
  game: "GTFO",
  description: "BepInEx pack",
  size: 8192,
  filename: "BepInEx-BepInExPack_GTFO-3.2.4.zip",
  url: "https://example.com/bepinex.zip",
  version: "3.2.4",
  extractTo: ".",
  extractSubdir: "BepInExPack_GTFO",
};

describe("applyDownloadProgress", () => {
  it("keeps status as downloading even when done: true arrives", () => {
    const prev: Record<string, DownloadState> = {
      "mc-pack": {
        status: "downloading",
        percent: 50,
        downloaded: 500,
        total: 1000,
        speedBps: 100,
        etaSeconds: 5,
        folder: "C:\\Instances",
      },
    };
    const next = applyDownloadProgress(prev, {
      modId: "mc-pack",
      downloaded: 1000,
      total: 1000,
      percent: 100,
      speedBps: 200,
      etaSeconds: 0,
      done: true,
    });
    expect(next["mc-pack"].status).toBe("downloading");
    expect(next["mc-pack"].percent).toBe(100);
    expect(next["mc-pack"].folder).toBe("C:\\Instances");
  });

  it("ignores late events after error, extracting, done, or unknown modId", () => {
    const errState: Record<string, DownloadState> = {
      a: {
        status: "error",
        percent: 10,
        downloaded: 100,
        total: 1000,
        speedBps: 0,
        etaSeconds: 0,
        error: "network failed",
      },
      b: {
        status: "extracting",
        percent: 25,
        downloaded: 1000,
        total: 1000,
        speedBps: 0,
        etaSeconds: 0,
      },
      c: {
        status: "done",
        percent: 100,
        downloaded: 1000,
        total: 1000,
        speedBps: 0,
        etaSeconds: 0,
      },
    };
    for (const modId of ["a", "b", "c", "steam-patch"]) {
      const next = applyDownloadProgress(errState, {
        modId,
        downloaded: 500,
        total: 1000,
        percent: 50,
        speedBps: 100,
        etaSeconds: 5,
        done: false,
      });
      expect(next).toBe(errState);
    }
  });
});

describe("applyInstallProgress", () => {
  it("applies only while extracting and keeps status as extracting on done: true", () => {
    const prev: Record<string, DownloadState> = {
      "mc-pack": {
        status: "extracting",
        percent: 0,
        downloaded: 1000,
        total: 1000,
        speedBps: 0,
        etaSeconds: 0,
      },
    };
    const next = applyInstallProgress(prev, {
      modId: "mc-pack",
      extracted: 10,
      total: 10,
      percent: 100,
      done: true,
      message: "Done",
    });
    expect(next["mc-pack"].status).toBe("extracting");
    expect(next["mc-pack"].percent).toBe(100);
    expect(next["mc-pack"].message).toBe("Done");
  });

  it("ignores late install events after error or for unknown modIds", () => {
    const prev: Record<string, DownloadState> = {
      "mc-pack": {
        status: "error",
        percent: 30,
        downloaded: 1000,
        total: 1000,
        speedBps: 0,
        etaSeconds: 0,
        error: "corrupt zip",
      },
    };
    expect(
      applyInstallProgress(prev, {
        modId: "mc-pack",
        extracted: 5,
        total: 10,
        percent: 50,
        done: false,
        message: "Extracting…",
      }),
    ).toBe(prev);
    expect(
      applyInstallProgress(prev, {
        modId: "steam",
        extracted: 1,
        total: 1,
        percent: 100,
        done: true,
        message: "Steam",
      }),
    ).toBe(prev);
  });
});

describe("runModInstall", () => {
  it("records actual zipPath for plain mods and prevents concurrent double-start", async () => {
    let state: Record<string, DownloadState> = {};
    const inFlight = new Set<string>();
    let resolveDownload!: (path: string) => void;
    const download = vi.fn(
      () => new Promise<string>((r) => (resolveDownload = r)),
    );
    const installMinecraftPack = vi.fn();
    const installZipMod = vi.fn();
    const recordInstalledMod = vi.fn(async () => {});
    const verifyGameFile = vi.fn(async () => {});
    const onInstalled = vi.fn<(rec: InstalledMod) => void>();

    const deps = {
      inFlight,
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      download,
      installMinecraftPack,
      installZipMod,
      recordInstalledMod,
      verifyGameFile,
    };

    const first = runModInstall(plainMod, "C:\\Mods\\GTAV", deps, onInstalled);
    const second = runModInstall(plainMod, "C:\\Mods\\GTAV", deps, onInstalled);

    expect(await second).toBe(false);
    expect(download).toHaveBeenCalledTimes(1);
    expect(state[plainMod.id].status).toBe("downloading");

    resolveDownload("C:\\Mods\\GTAV\\menu.zip");
    expect(await first).toBe(true);

    expect(installMinecraftPack).not.toHaveBeenCalled();
    expect(installZipMod).not.toHaveBeenCalled();
    expect(verifyGameFile).not.toHaveBeenCalled();
    expect(recordInstalledMod).toHaveBeenCalledWith(
      "gtav-menu",
      "Menu",
      "GTA V",
      "1.0.0",
      "",
      "",
      "",
      "C:\\Mods\\GTAV\\menu.zip",
    );
    expect(onInstalled).toHaveBeenCalledWith(
      expect.objectContaining({ path: "C:\\Mods\\GTAV\\menu.zip" }),
    );
    expect(state[plainMod.id].status).toBe("done");
    expect(state[plainMod.id].installPath).toBe("C:\\Mods\\GTAV");
    expect(inFlight.size).toBe(0);
  });

  it("uses mod.name fallback for instanceName and records instanceDir for Minecraft packs", async () => {
    let state: Record<string, DownloadState> = {};
    const statuses: string[] = [];
    const deps = {
      inFlight: new Set<string>(),
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
        statuses.push(state[packMod.id].status);
      },
      download: vi.fn(async () => "C:\\Prism\\instances\\pack.zip"),
      installMinecraftPack: vi.fn(async () => "C:\\Prism\\instances\\Cool Pack"),
      installZipMod: vi.fn(),
      recordInstalledMod: vi.fn(async () => {}),
      verifyGameFile: vi.fn(async () => {}),
    };

    const ok = await runModInstall(packMod, "C:\\Prism\\instances", deps);
    expect(ok).toBe(true);
    expect(statuses).toEqual(["downloading", "extracting", "done"]);
    expect(deps.installZipMod).not.toHaveBeenCalled();
    expect(deps.installMinecraftPack).toHaveBeenCalledWith(
      "mc-pack",
      "C:\\Prism\\instances\\pack.zip",
      "Cool Pack",
      "1.20.1",
      "fabric",
      "0.16.9",
    );
    expect(deps.recordInstalledMod).toHaveBeenCalledWith(
      "mc-pack",
      "Cool Pack",
      "Minecraft",
      "2.0.0",
      "fabric",
      "1.20.1",
      "Cool Pack",
      "C:\\Prism\\instances\\Cool Pack",
    );
    expect(state[packMod.id].installPath).toBe(
      "C:\\Prism\\instances\\Cool Pack",
    );
  });

  it("sets error state and clears inFlight on failure so retry works", async () => {
    let state: Record<string, DownloadState> = {};
    const inFlight = new Set<string>();
    const deps = {
      inFlight,
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      download: vi.fn(async () => {
        throw new Error("disk full");
      }),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(),
      recordInstalledMod: vi.fn(),
      verifyGameFile: vi.fn(async () => {}),
    };

    const ok = await runModInstall(plainMod, "C:\\Mods", deps);
    expect(ok).toBe(false);
    expect(state[plainMod.id].status).toBe("error");
    expect(state[plainMod.id].error).toBe("disk full");
    expect(inFlight.size).toBe(0);
  });

  it("invokes installZipMod and records returned installPath for extracted zip mods", async () => {
    let state: Record<string, DownloadState> = {};
    const statuses: string[] = [];
    const messages: (string | undefined)[] = [];
    const onInstalled = vi.fn<(rec: InstalledMod) => void>();
    const deps = {
      inFlight: new Set<string>(),
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
        statuses.push(state[extractedZipMod.id].status);
        messages.push(state[extractedZipMod.id].message);
      },
      download: vi.fn(
        async () => "C:\\Games\\GTFO\\BepInEx-BepInExPack_GTFO-3.2.4.zip",
      ),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(async () => "C:\\Games\\GTFO"),
      recordInstalledMod: vi.fn(async () => {}),
      verifyGameFile: vi.fn(async () => {}),
    };

    const ok = await runModInstall(
      extractedZipMod,
      "C:\\Games\\GTFO",
      deps,
      onInstalled,
    );
    expect(ok).toBe(true);
    expect(statuses).toEqual(["downloading", "extracting", "done"]);
    expect(messages[1]).toBe("Extracting mod…");
    expect(deps.installMinecraftPack).not.toHaveBeenCalled();
    expect(deps.installZipMod).toHaveBeenCalledWith(
      "bepinexpack-gtfo",
      "C:\\Games\\GTFO\\BepInEx-BepInExPack_GTFO-3.2.4.zip",
      "C:\\Games\\GTFO",
      ".",
      "BepInExPack_GTFO",
    );
    expect(deps.recordInstalledMod).toHaveBeenCalledWith(
      "bepinexpack-gtfo",
      "BepInExPack GTFO",
      "GTFO",
      "3.2.4",
      "",
      "",
      "",
      "C:\\Games\\GTFO",
    );
    expect(onInstalled).toHaveBeenCalledWith(
      expect.objectContaining({ path: "C:\\Games\\GTFO" }),
    );
  });

  it("passes empty extractSubdir to installZipMod when omitted", async () => {
    let state: Record<string, DownloadState> = {};
    const pluginMod: Mod = {
      ...extractedZipMod,
      id: "gtfo-lobby-expansion",
      name: "LobbyExpansion",
      filename: "Cactus-LobbyExpansion-1.0.2.zip",
      version: "1.0.2",
      extractTo: "BepInEx/plugins",
      extractSubdir: undefined,
    };
    const deps = {
      inFlight: new Set<string>(),
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      download: vi.fn(
        async () => "C:\\Games\\GTFO\\Cactus-LobbyExpansion-1.0.2.zip",
      ),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(async () => "C:\\Games\\GTFO\\BepInEx\\plugins"),
      recordInstalledMod: vi.fn(async () => {}),
      verifyGameFile: vi.fn(async () => {}),
    };

    const ok = await runModInstall(pluginMod, "C:\\Games\\GTFO", deps);
    expect(ok).toBe(true);
    expect(deps.installZipMod).toHaveBeenCalledWith(
      "gtfo-lobby-expansion",
      "C:\\Games\\GTFO\\Cactus-LobbyExpansion-1.0.2.zip",
      "C:\\Games\\GTFO",
      "BepInEx/plugins",
      "",
    );
    expect(deps.recordInstalledMod).toHaveBeenCalledWith(
      "gtfo-lobby-expansion",
      "LobbyExpansion",
      "GTFO",
      "1.0.2",
      "",
      "",
      "",
      "C:\\Games\\GTFO\\BepInEx\\plugins",
    );
    expect(state[pluginMod.id].status).toBe("done");
  });

  it("calls verifyGameFile before download when mod.requireFile is set", async () => {
    let state: Record<string, DownloadState> = {};
    const calls: string[] = [];
    const verifiedMod: Mod = {
      ...extractedZipMod,
      requireFile: "GTFO.exe",
    };
    const deps = {
      inFlight: new Set<string>(),
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      verifyGameFile: vi.fn(async () => {
        calls.push("verify");
      }),
      download: vi.fn(async () => {
        calls.push("download");
        return "C:\\Games\\GTFO\\BepInEx-BepInExPack_GTFO-3.2.4.zip";
      }),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(async () => {
        calls.push("extract");
        return "C:\\Games\\GTFO";
      }),
      recordInstalledMod: vi.fn(async () => {}),
    };

    const ok = await runModInstall(verifiedMod, "C:\\Games\\GTFO", deps);
    expect(ok).toBe(true);
    expect(deps.verifyGameFile).toHaveBeenCalledWith(
      "C:\\Games\\GTFO",
      "GTFO.exe",
    );
    expect(deps.download).toHaveBeenCalledWith(
      "bepinexpack-gtfo",
      "https://example.com/bepinex.zip",
      "C:\\Games\\GTFO",
      "BepInEx-BepInExPack_GTFO-3.2.4.zip",
      "",
    );
    expect(calls).toEqual(["verify", "download", "extract"]);
    expect(state[verifiedMod.id].status).toBe("done");
  });

  it("passes mod.sha256 to download when present", async () => {
    let state: Record<string, DownloadState> = {};
    const hashedMod: Mod = {
      ...plainMod,
      sha256: "b".repeat(64),
    };
    const deps = {
      inFlight: new Set<string>(),
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      download: vi.fn(async () => "C:\\Mods\\GTAV\\menu.zip"),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(),
      recordInstalledMod: vi.fn(async () => {}),
      verifyGameFile: vi.fn(async () => {}),
    };

    expect(await runModInstall(hashedMod, "C:\\Mods\\GTAV", deps)).toBe(true);
    expect(deps.download).toHaveBeenCalledWith(
      "gtav-menu",
      "https://example.com/menu.zip",
      "C:\\Mods\\GTAV",
      "menu.zip",
      "b".repeat(64),
    );
    expect(state[hashedMod.id].status).toBe("done");
  });

  it("aborts with error without downloading when verifyGameFile fails", async () => {
    let state: Record<string, DownloadState> = {};
    const inFlight = new Set<string>();
    const verifiedMod: Mod = {
      ...extractedZipMod,
      requireFile: "GTFO.exe",
    };
    const errMsg =
      "GTFO.exe not found in C:\\WrongFolder — select the game folder in Settings";
    const deps = {
      inFlight,
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      verifyGameFile: vi.fn(async () => {
        throw new Error(errMsg);
      }),
      download: vi.fn(),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(),
      recordInstalledMod: vi.fn(),
    };

    const ok = await runModInstall(verifiedMod, "C:\\WrongFolder", deps);
    expect(ok).toBe(false);
    expect(deps.verifyGameFile).toHaveBeenCalledWith(
      "C:\\WrongFolder",
      "GTFO.exe",
    );
    expect(deps.download).not.toHaveBeenCalled();
    expect(deps.installZipMod).not.toHaveBeenCalled();
    expect(deps.installMinecraftPack).not.toHaveBeenCalled();
    expect(deps.recordInstalledMod).not.toHaveBeenCalled();
    expect(state[verifiedMod.id].status).toBe("error");
    expect(state[verifiedMod.id].error).toBe(errMsg);
    expect(inFlight.size).toBe(0);
  });

  it("resets cleanly to idle without error when download is canceled", async () => {
    let state: Record<string, DownloadState> = {};
    const inFlight = new Set<string>();
    const deps = {
      inFlight,
      setDownloads: (
        updater: (
          prev: Record<string, DownloadState>,
        ) => Record<string, DownloadState>,
      ) => {
        state = updater(state);
      },
      download: vi.fn(async () => {
        throw new Error("download aborted: DOWNLOAD_CANCELED");
      }),
      installMinecraftPack: vi.fn(),
      installZipMod: vi.fn(),
      recordInstalledMod: vi.fn(),
      verifyGameFile: vi.fn(async () => {}),
    };

    const ok = await runModInstall(plainMod, "C:\\Mods\\GTAV", deps);
    expect(ok).toBe(false);
    expect(state[plainMod.id]).toEqual({
      status: "idle",
      percent: 0,
      downloaded: 0,
      total: 0,
      speedBps: 0,
      etaSeconds: 0,
      folder: "C:\\Mods\\GTAV",
    });
    expect(state[plainMod.id].error).toBeUndefined();
    expect(deps.installMinecraftPack).not.toHaveBeenCalled();
    expect(deps.installZipMod).not.toHaveBeenCalled();
    expect(deps.recordInstalledMod).not.toHaveBeenCalled();
    expect(inFlight.size).toBe(0);
  });
});
