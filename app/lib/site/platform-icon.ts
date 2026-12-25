// A site published through Birta should never show the browser's blank-document
// icon (an address that opens must look published). When a site ships
// no icon of its own at an address a browser asks for, the platform's mark
// answers there instead of the not-found. Only root-level names a browser
// requests on its own — or that a page commonly links without shipping the file
// — are covered; every other missing file stays a plain not-found.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { logger } from "@/lib/logger";
import { PLATFORM_ICONS } from "@/lib/site/platform-icon-files";

// The site's own icon always wins (this runs only after storage came up empty),
// so the only staleness at risk is ours-instead-of-theirs right after a site
// starts shipping its own — the same bounded window assets already accept.
const MAX_AGE_SECONDS = 300;

// Read once per file per process: these are a handful of kilobytes served on
// every visit to every hosted site.
const cache = new Map<string, Uint8Array<ArrayBuffer>>();

/** One platform icon's bytes, read at most once per process; null if unreadable. */
function bytesFor(file: readonly string[]): Uint8Array<ArrayBuffer> | null {
  const key = file.join("/");
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    // Copied into a plain ArrayBuffer: a response body cannot be backed by the
    // shared-memory buffer Node's Buffer type allows.
    const raw = readFileSync(join(process.cwd(), ...file));
    const bytes = new Uint8Array(new ArrayBuffer(raw.byteLength));
    bytes.set(raw);
    cache.set(key, bytes);
    return bytes;
  } catch (e: unknown) {
    // A platform icon that can't be read costs the fallback, not the response:
    // the caller answers with its own not-found, exactly as before.
    logger.warn("site.platform_icon_unreadable", {
      file: key,
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

/**
 * The platform icon standing in for an icon the site does not ship — null for
 * any other path, and null if the icon file itself is unreadable, so the caller
 * falls back to its own not-found. `extraHeaders` carries the surface's own
 * response headers and wins over the caching default (a version address answers
 * per viewer).
 */
export function platformIconFallback(
  rel: string,
  extraHeaders: Record<string, string> = {},
): Response | null {
  const fallback = PLATFORM_ICONS[rel];
  if (fallback === undefined) return null;
  const bytes = bytesFor(fallback.file);
  if (bytes === null) return null;
  return new Response(bytes, {
    headers: {
      // The caller's own headers win over the caching default: a live site answers
      // every visitor the same, a version address answers per viewer.
      "Cache-Control": `public, max-age=${MAX_AGE_SECONDS}`,
      ...extraHeaders,
      "Content-Type": fallback.type,
    },
  });
}
