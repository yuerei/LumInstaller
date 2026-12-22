import { describe, it, expect } from "vitest";
import { shouldApplySteamRefresh } from "./useSteamPatch";

describe("shouldApplySteamRefresh", () => {
  it("allows refresh only when request ID matches and neither apply nor close is active", () => {
    expect(shouldApplySteamRefresh(3, 3, false, false)).toBe(true);
    expect(shouldApplySteamRefresh(2, 3, false, false)).toBe(false);
    expect(shouldApplySteamRefresh(3, 3, true, false)).toBe(false);
    expect(shouldApplySteamRefresh(3, 3, false, true)).toBe(false);
  });
});
