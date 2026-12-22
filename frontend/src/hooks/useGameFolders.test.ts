import { describe, it, expect, vi } from "vitest";
import { resolveGameDefault } from "./useGameFolders";

describe("resolveGameDefault", () => {
  it("shares one in-flight promise across concurrent callers so all receive the default", async () => {
    const cache = new Map<string, Promise<string>>();
    let resolveFetch!: (val: string) => void;
    const fetchDefault = vi.fn(
      () => new Promise<string>((r) => (resolveFetch = r)),
    );
    const onResolved = vi.fn();

    const p1 = resolveGameDefault(cache, "Minecraft", fetchDefault, onResolved);
    const p2 = resolveGameDefault(cache, "Minecraft", fetchDefault, onResolved);

    expect(fetchDefault).toHaveBeenCalledTimes(1);
    resolveFetch("C:\\Prism\\instances");

    expect(await p1).toBe("C:\\Prism\\instances");
    expect(await p2).toBe("C:\\Prism\\instances");
    expect(onResolved).toHaveBeenCalledTimes(1);
    expect(onResolved).toHaveBeenCalledWith("Minecraft", "C:\\Prism\\instances");
  });

  it("evicts failed lookups so later retries succeed", async () => {
    const cache = new Map<string, Promise<string>>();
    const fetchDefault = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("rpc failed"))
      .mockResolvedValueOnce("D:\\Games\\GTFO");

    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await resolveGameDefault(cache, "GTFO", fetchDefault)).toBe("");
    expect(cache.has("GTFO")).toBe(false);

    expect(await resolveGameDefault(cache, "GTFO", fetchDefault)).toBe(
      "D:\\Games\\GTFO",
    );
    expect(fetchDefault).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
