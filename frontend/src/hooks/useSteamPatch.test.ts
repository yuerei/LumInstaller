import { describe, it, expect } from "vitest";
import { canApplySteamPatch, shouldApplySteamRefresh } from "./useSteamPatch";

describe("shouldApplySteamRefresh", () => {
  it("allows refresh only when request ID matches and neither apply nor close is active", () => {
    expect(shouldApplySteamRefresh(3, 3, false, false)).toBe(true);
    expect(shouldApplySteamRefresh(2, 3, false, false)).toBe(false);
    expect(shouldApplySteamRefresh(3, 3, true, false)).toBe(false);
    expect(shouldApplySteamRefresh(3, 3, false, true)).toBe(false);
  });
});

describe("canApplySteamPatch", () => {
  it("requires Steam stopped, a verified Steam folder, and no active patch", () => {
    expect(canApplySteamPatch("idle", false, "C:\\Steam", "ok")).toBe(true);
    expect(canApplySteamPatch("done", false, "C:\\Steam", "ok")).toBe(true);
    expect(canApplySteamPatch("working", false, "C:\\Steam", "ok")).toBe(false);
    expect(canApplySteamPatch("idle", true, "C:\\Steam", "ok")).toBe(false);
    expect(canApplySteamPatch("idle", null, "C:\\Steam", "ok")).toBe(false);
    expect(canApplySteamPatch("idle", false, "", "ok")).toBe(false);
    expect(canApplySteamPatch("idle", false, "C:\\Steam", "idle")).toBe(false);
    expect(canApplySteamPatch("idle", false, "C:\\Steam", "checking")).toBe(false);
    expect(canApplySteamPatch("idle", false, "C:\\Steam", "missing")).toBe(false);
  });
});
