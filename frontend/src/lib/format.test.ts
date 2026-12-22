import { describe, it, expect } from "vitest";
import { formatBytes, formatSpeed, formatEta } from "./format";

describe("formatBytes", () => {
  it("handles zero, negative, and non-finite inputs safely", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-5)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(Number.NEGATIVE_INFINITY)).toBe("0 B");
  });

  it("clamps sub-byte and petabyte+ values without undefined units", () => {
    expect(formatBytes(0.4)).toBe("0 B");
    expect(formatBytes(0.9)).toBe("1 B");
    expect(formatBytes(1024 ** 5)).toBe("1024.0 TB");
    expect(formatBytes(1024 ** 6)).toBe("1048576.0 TB");
  });

  it("formats standard byte units", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatBytes(2 * 1024 ** 3)).toBe("2.0 GB");
  });
});

describe("formatSpeed", () => {
  it("never produces undefined/s on edge inputs", () => {
    expect(formatSpeed(0)).toBe("0 B/s");
    expect(formatSpeed(0.4)).toBe("0 B/s");
    expect(formatSpeed(-10)).toBe("0 B/s");
    expect(formatSpeed(Number.NaN)).toBe("0 B/s");
    expect(formatSpeed(Number.POSITIVE_INFINITY)).toBe("0 B/s");
    expect(formatSpeed(1024 ** 5)).toBe("1024.0 TB/s");
    expect(formatSpeed(5 * 1024 * 1024)).toBe("5.0 MB/s");
  });
});

describe("formatEta", () => {
  it("handles invalid and non-positive values", () => {
    expect(formatEta(0)).toBe("--");
    expect(formatEta(-5)).toBe("--");
    expect(formatEta(Number.NaN)).toBe("--");
    expect(formatEta(Number.POSITIVE_INFINITY)).toBe("--");
  });

  it("formats seconds, minutes, and hours", () => {
    expect(formatEta(45)).toBe("45s");
    expect(formatEta(125)).toBe("2m 5s");
    expect(formatEta(3660)).toBe("1h 1m");
  });
});
