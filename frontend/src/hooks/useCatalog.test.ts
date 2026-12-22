import { describe, it, expect } from "vitest";
import { parseCatalog } from "./useCatalog";
import { isMinecraftPack } from "@/data/catalog";

describe("parseCatalog", () => {
  it("parses a valid catalog with mods and optional metadata", () => {
    const raw = JSON.stringify({
      version: 1,
      updatedAt: "2026-01-01T00:00:00Z",
      mods: [
        {
          id: "pack-1",
          name: "Pack One",
          game: "Minecraft",
          description: "A pack",
          size: 4096,
          filename: "pack.zip",
          url: "https://example.com/pack.zip",
          version: "1.2.3",
          minecraft: "1.20.1",
          loader: "fabric",
          fabric: "0.16.9",
          instanceName: "PackOne",
        },
      ],
    });

    const catalog = parseCatalog(raw);
    expect(catalog.version).toBe(1);
    expect(catalog.updatedAt).toBe("2026-01-01T00:00:00Z");
    expect(catalog.mods).toHaveLength(1);
    expect(catalog.mods[0]).toEqual({
      id: "pack-1",
      name: "Pack One",
      game: "Minecraft",
      description: "A pack",
      size: 4096,
      filename: "pack.zip",
      url: "https://example.com/pack.zip",
      version: "1.2.3",
      minecraft: "1.20.1",
      loader: "fabric",
      forge: undefined,
      fabric: "0.16.9",
      instanceName: "PackOne",
    });
  });

  it("sanitizes non-string optional/nullable fields so isMinecraftPack never throws", () => {
    const raw = JSON.stringify({
      version: 1,
      updatedAt: 12345,
      mods: [
        {
          id: "bad-fields",
          name: "Weird Mod",
          game: "Minecraft",
          url: "https://example.com/mod.zip",
          description: { nested: true },
          filename: 42,
          size: -10,
          version: ["1.0"],
          minecraft: 1201,
          loader: "quilt",
          forge: { bad: 1 },
          fabric: null,
          instanceName: 999,
        },
        { id: 123, name: "Missing string id", game: "GTA", url: "https://x" },
        null,
        "not-an-object",
      ],
    });

    const catalog = parseCatalog(raw);
    expect(catalog.updatedAt).toBeUndefined();
    expect(catalog.mods).toHaveLength(1);

    const mod = catalog.mods[0];
    expect(mod.description).toBe("");
    expect(mod.filename).toBe("");
    expect(mod.size).toBe(0);
    expect(mod.version).toBeUndefined();
    expect(mod.minecraft).toBeUndefined();
    expect(mod.loader).toBeUndefined();
    expect(mod.forge).toBeUndefined();
    expect(mod.fabric).toBeUndefined();
    expect(mod.instanceName).toBeUndefined();
    expect(() => isMinecraftPack(mod)).not.toThrow();
    expect(isMinecraftPack(mod)).toBe(false);
  });

  it("handles empty mods arrays", () => {
    const catalog = parseCatalog(JSON.stringify({ version: 1, mods: [] }));
    expect(catalog.mods).toEqual([]);
  });

  it("throws on invalid JSON, non-object roots, wrong version, or missing mods", () => {
    expect(() => parseCatalog("{bad json")).toThrow();
    expect(() => parseCatalog("null")).toThrow("Catalog root is not an object");
    expect(() => parseCatalog("[]")).toThrow("Catalog root is not an object");
    expect(() => parseCatalog(JSON.stringify({ version: 2, mods: [] }))).toThrow(
      "Unsupported catalog version",
    );
    expect(() => parseCatalog(JSON.stringify({ version: 1 }))).toThrow(
      "Catalog has no mods array",
    );
  });
});
