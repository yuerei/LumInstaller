export interface FriendlyError {
  summary: string;
  detail?: string;
}

const ERROR_PATTERNS: ReadonlyArray<{ pattern: RegExp; summary: string }> = [
  {
    pattern:
      /(no such host|connection refused|network is unreachable|offline|dial tcp|failed to fetch|enotfound|econnrefused|econnreset|socket hang up|\bdns\b)/i,
    summary:
      "Couldn't reach the server. Check your internet connection and try again.",
  },
  {
    pattern:
      /(timed out|timeout|deadline exceeded|etimedout|context deadline)/i,
    summary:
      "The download timed out. Check your connection and try again.",
  },
  {
    pattern:
      /(sha-?256|checksum|hash mismatch|digest mismatch|integrity)/i,
    summary:
      "The downloaded file didn't match its safety check. Try downloading again.",
  },
  {
    pattern:
      /(access is denied|permission denied|NEEDS_ADMIN|eacces|eperm|elevation required|requires administrator)/i,
    summary:
      "Windows blocked access to that folder. Try running as administrator or picking a different folder.",
  },
  {
    pattern: /(no space left|not enough space|disk full|enospc)/i,
    summary:
      "Not enough free disk space to finish installing. Free up some space and try again.",
  },
  {
    pattern:
      /(being used by another process|sharing violation|ebusy|text file busy)/i,
    summary:
      "A game file is currently in use. Close the game and try again.",
  },
  {
    pattern:
      /(not found|no such file|cannot find the (path|file)|enoent|does not exist)/i,
    summary:
      "A required file wasn't found in that folder. Double-check your game folder.",
  },
];

const TECHNICAL_SIGNAL =
  /(\n|https?:\/\/|[a-zA-Z]:\\|\/[a-z0-9._-]+\/[a-z0-9._-]+|:\s.*:\s|0x[0-9a-f]+|exit status|status code \d|panic:|invalid character|unexpected EOF|runtime error)/i;

function extractRawMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message.trim();
  }
  if (typeof err === "string") {
    return err.trim();
  }
  if (
    err !== null &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    return (err as { message: string }).message.trim();
  }
  if (err == null) {
    return "";
  }
  return String(err).trim();
}

export function formatUserError(err: unknown): FriendlyError {
  const raw = extractRawMessage(err);
  if (!raw) {
    return { summary: "Something went wrong. Please try again." };
  }

  for (const { pattern, summary } of ERROR_PATTERNS) {
    if (pattern.test(raw)) {
      return summary === raw ? { summary } : { summary, detail: raw };
    }
  }

  if (raw.length > 140 || TECHNICAL_SIGNAL.test(raw)) {
    return {
      summary: "Something went wrong. Try again, or check the details below.",
      detail: raw,
    };
  }

  return { summary: raw };
}
