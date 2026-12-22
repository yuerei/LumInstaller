import { useState, useEffect, useCallback, useRef } from "react";
import { EventsOn } from "../../wailsjs/runtime/runtime";
import { FetchCatalog } from "../../wailsjs/go/main/App";
import {
  type Catalog,
  type Mod,
  fallbackCatalog,
  SUPPORTED_CATALOG_VERSION,
} from "@/data/catalog";

type Status = "loading" | "ready" | "error";
export type CatalogSource = "remote" | "cache" | null;

export function parseCatalogSource(value: unknown): CatalogSource {
  return value === "remote" || value === "cache" ? value : null;
}

function isModRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const m = value as Record<string, unknown>;
  return (
    typeof m.id === "string" &&
    typeof m.name === "string" &&
    typeof m.game === "string" &&
    typeof m.url === "string"
  );
}

function optString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  return list.length > 0 ? list : undefined;
}

export function parseCatalog(raw: string): Catalog {
  const data = JSON.parse(raw) as unknown;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("Catalog root is not an object");
  }
  const obj = data as Record<string, unknown>;

  if (obj.version !== SUPPORTED_CATALOG_VERSION) {
    throw new Error(
      `Unsupported catalog version ${String(obj.version)} (expected ${SUPPORTED_CATALOG_VERSION})`,
    );
  }
  if (!Array.isArray(obj.mods)) {
    throw new Error("Catalog has no mods array");
  }

  // Keep only well-formed entries, strictly validating every field type so
  // malformed JSON cannot crash isMinecraftPack or React rendering.
  const mods: Mod[] = obj.mods.filter(isModRecord).map((m) => ({
    id: m.id as string,
    name: m.name as string,
    game: m.game as string,
    url: m.url as string,
    description: typeof m.description === "string" ? m.description : "",
    size:
      typeof m.size === "number" && Number.isFinite(m.size) && m.size >= 0
        ? m.size
        : 0,
    filename: typeof m.filename === "string" ? m.filename : "",
    sha256: optString(m.sha256),
    version: optString(m.version),
    minecraft: optString(m.minecraft),
    loader:
      m.loader === "forge" || m.loader === "fabric" ? m.loader : undefined,
    forge: optString(m.forge),
    fabric: optString(m.fabric),
    instanceName: optString(m.instanceName),
    extractTo: optString(m.extractTo),
    extractSubdir: optString(m.extractSubdir),
    requireFile: optString(m.requireFile),
    requires: optStringArray(m.requires),
  }));

  return {
    version: obj.version,
    updatedAt: optString(obj.updatedAt),
    mods,
  };
}

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>(fallbackCatalog);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<CatalogSource>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      off = EventsOn("catalog:source", (rawSource: unknown) => {
        const parsed = parseCatalogSource(rawSource);
        if (parsed !== null) {
          setSource(parsed);
        }
      });
    } catch {
      // Wails runtime may be unavailable in unit tests or standalone previews.
    }
    return () => {
      try {
        off?.();
      } catch {
        /* ignore */
      }
    };
  }, []);

  const load = useCallback(async () => {
    const reqId = ++reqIdRef.current;
    setStatus("loading");
    setError(null);
    setSource(null);
    try {
      const raw = await FetchCatalog();
      if (reqId !== reqIdRef.current) return;
      setCatalog(parseCatalog(raw));
      setStatus("ready");
    } catch (e) {
      if (reqId !== reqIdRef.current) return;
      console.error("catalog load failed", e);
      setError(String(e instanceof Error ? e.message : e));
      setCatalog(fallbackCatalog);
      setSource(null);
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
    return () => {
      reqIdRef.current++;
    };
  }, [load]);

  return { catalog, status, error, source, reload: load };
}
