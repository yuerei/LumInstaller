import { describe, expect, it } from "vitest";
import { formatUserError } from "./errors";

describe("formatUserError", () => {
  it("maps network and DNS errors to a friendly offline message", () => {
    const raw =
      'Get "https://github.com/org/repo/releases": dial tcp: lookup github.com: no such host';
    const res = formatUserError(new Error(raw));
    expect(res.summary).toBe(
      "Couldn't reach the server. Check your internet connection and try again.",
    );
    expect(res.detail).toBe(raw);
  });

  it("maps connection refused errors", () => {
    const raw = "dial tcp 127.0.0.1:443: connectex: connection refused";
    const res = formatUserError(raw);
    expect(res.summary).toContain("Couldn't reach the server");
    expect(res.detail).toBe(raw);
  });

  it("maps timeout and deadline exceeded errors", () => {
    const raw = "context deadline exceeded (Client.Timeout exceeded)";
    const res = formatUserError(raw);
    expect(res.summary).toBe(
      "The download timed out. Check your connection and try again.",
    );
    expect(res.detail).toBe(raw);
  });

  it("maps checksum and sha256 errors", () => {
    const raw = "sha256 mismatch: expected abc123, got def456";
    const res = formatUserError(raw);
    expect(res.summary).toBe(
      "The downloaded file didn't match its safety check. Try downloading again.",
    );
    expect(res.detail).toBe(raw);
  });

  it("maps permission and NEEDS_ADMIN errors", () => {
    const raw = "NEEDS_ADMIN: open C:\\Program Files\\Game: Access is denied.";
    const res = formatUserError(raw);
    expect(res.summary).toBe(
      "Windows blocked access to that folder. Try running as administrator or picking a different folder.",
    );
    expect(res.detail).toBe(raw);
  });

  it("maps missing file errors", () => {
    const raw = "open C:\\Games\\data.pak: The system cannot find the file specified (not found)";
    const res = formatUserError(raw);
    expect(res.summary).toBe(
      "A required file wasn't found in that folder. Double-check your game folder.",
    );
    expect(res.detail).toBe(raw);
  });

  it("maps file-in-use and disk-full errors", () => {
    expect(
      formatUserError("The process cannot access the file because it is being used by another process.").summary,
    ).toContain("currently in use");
    expect(formatUserError("write pak: no space left on device").summary).toContain(
      "free disk space",
    );
  });

  it("wraps technical fallback strings while preserving raw detail", () => {
    const raw = "install: extract: invalid character '<' looking for beginning of value";
    const res = formatUserError(raw);
    expect(res.summary).toBe(
      "Something went wrong. Try again, or check the details below.",
    );
    expect(res.detail).toBe(raw);
  });

  it("returns short plain messages directly without redundant detail", () => {
    const res = formatUserError("Pick your game folder first.");
    expect(res).toEqual({ summary: "Pick your game folder first." });
  });

  it("handles empty, nullish, and plain object inputs", () => {
    expect(formatUserError(null)).toEqual({
      summary: "Something went wrong. Please try again.",
    });
    expect(formatUserError({ message: "permission denied" }).summary).toContain(
      "Windows blocked access",
    );
  });
});
