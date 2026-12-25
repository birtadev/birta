// Reading a zip send: archive paths are draft paths. fflate does not
// report entry attributes, so symlinks are found by reading the central directory
// directly — a symlink is refused as an unsafe path, never followed or stored.

import { unzipSync } from "fflate";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const UNIX_HOST = 3;
const SYMLINK_MODE = 0xa000;
const FILE_TYPE_MASK = 0xf000;
const UTF8_FLAG = 0x0800;
// A 32-bit size field holding this means the real size sits in a zip64 extra field.
const ZIP64_SIZE = 0xffffffff;

export type ZipRead =
  | {
      kind: "ok";
      files: Map<string, Uint8Array>;
      symlinks: Set<string>;
      // Entries `skip` turned away: named in the answer, never inflated or counted.
      skipped: string[];
      duplicates: string[];
    }
  | { kind: "unreadable" }
  | { kind: "too-large" };

/** Locate the end-of-central-directory record, scanning back over a trailing comment. */
function findEocd(view: DataView): number {
  const last = view.byteLength - 22;
  for (let at = last; at >= 0 && at >= last - 0xffff; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  return -1;
}

/**
 * A name without the UTF-8 flag, one character per byte exactly as fflate decodes it:
 * the `latin1` TextDecoder is really windows-1252 and would name bytes 0x80–0x9F
 * differently, letting a symlink slip past the match by name.
 */
function byteName(raw: Uint8Array): string {
  let name = "";
  for (const byte of raw) name += String.fromCharCode(byte);
  return name;
}

interface CentralDirectory {
  symlinks: Set<string>;
  duplicates: string[];
  // Each entry's declared uncompressed size, null where only a zip64 field holds it.
  sizes: { name: string; size: number | null }[];
}

/** Symlinks, repeated names and declared sizes, read before anything is inflated. */
function scanCentralDirectory(bytes: Uint8Array): CentralDirectory | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const symlinks = new Set<string>();
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const sizes: CentralDirectory["sizes"] = [];
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== CENTRAL_SIGNATURE) return null;
    const host = view.getUint16(at + 4, true) >> 8;
    const flags = view.getUint16(at + 8, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const attrs = view.getUint32(at + 38, true);
    const size = view.getUint32(at + 24, true);
    const raw = bytes.subarray(at + 46, at + 46 + nameLength);
    const name = flags & UTF8_FLAG ? new TextDecoder("utf-8").decode(raw) : byteName(raw);
    if (host === UNIX_HOST && ((attrs >>> 16) & FILE_TYPE_MASK) === SYMLINK_MODE) symlinks.add(name);
    if (!name.endsWith("/")) {
      if (seen.has(name)) duplicates.push(name);
      seen.add(name);
      sizes.push({ name, size: size === ZIP64_SIZE ? null : size });
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return { symlinks, duplicates, sizes };
}

/**
 * Unpack a zip send. Declared sizes are summed before anything is inflated, so an
 * archive claiming more than `maxBytes` is refused without decompressing it; fflate
 * inflates into a buffer of the declared size, so an entry lying about its size cannot
 * grow past that sum either (tests/upload-zip.test.ts). Folder
 * entries are dropped, symlinks are returned apart, and names `skip` matches (junk and
 * secrets) are returned by name only, unread and uncounted.
 */
export function readZip(bytes: Uint8Array, maxBytes: number, skip: (name: string) => boolean): ZipRead {
  const scan = scanCentralDirectory(bytes);
  if (scan === null) return { kind: "unreadable" };
  // The whole sum first: fflate inflates each entry its filter accepts before it asks
  // about the next, so a sum kept only in the filter would inflate up to the ceiling.
  // A zip64 size is not known here; the filter below still counts it.
  const kept = scan.sizes.filter(({ name }) => !scan.symlinks.has(name) && !skip(name));
  if (kept.reduce((sum, { size }) => sum + (size ?? 0), 0) > maxBytes) return { kind: "too-large" };
  let declared = 0;
  const skipped: string[] = [];
  let tooLarge = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith("/") || scan.symlinks.has(file.name)) return false;
        if (skip(file.name)) {
          skipped.push(file.name);
          return false;
        }
        declared += file.originalSize;
        if (declared > maxBytes) tooLarge = true;
        return !tooLarge;
      },
    });
  } catch (_error: unknown) {
    return { kind: "unreadable" };
  }
  if (tooLarge) return { kind: "too-large" };
  return {
    kind: "ok",
    files: new Map(Object.entries(files)),
    symlinks: scan.symlinks,
    skipped,
    duplicates: scan.duplicates,
  };
}
