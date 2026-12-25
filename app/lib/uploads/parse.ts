// Turning a received send into its files: either form parts, each
// named by its draft path, or a zip whose archive paths are the draft paths.
// Everything after this sees one list of entries, whichever kind arrived.

import { isIgnored } from "@/lib/validation";

import { readZip } from "./zip";

/** One file of a send: its draft path (null when none was given) and its bytes. */
export interface SendEntry {
  path: string | null;
  bytes: Uint8Array;
  // A link inside an archive: refused as an unsafe path, never stored.
  symlink: boolean;
}

export type ParsedSend =
  | { kind: "ok"; entries: SendEntry[]; duplicates: string[] }
  | { kind: "unreadable" }
  | { kind: "too-large" };

const ZIP_TYPES = new Set(["application/zip", "application/x-zip-compressed"]);

/** Whether the bytes are a zip: by its local-header or empty-archive signature, or the declared type. */
function looksLikeZip(bytes: Uint8Array, contentType: string): boolean {
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (ZIP_TYPES.has(mediaType)) return true;
  const pk = bytes[0] === 0x50 && bytes[1] === 0x4b;
  return pk && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));
}

/** Paths that occur more than once, each named once. */
function repeated(paths: Iterable<string>): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const path of paths) {
    if (seen.has(path)) twice.add(path);
    seen.add(path);
  }
  return [...twice];
}

/** The form parts that carry files; a plain text field is not a file of the send. */
async function parseForm(bytes: Uint8Array, contentType: string): Promise<ParsedSend> {
  let form: FormData;
  try {
    // A fresh copy: Response wants a buffer that is not shared memory.
    form = await new Response(new Uint8Array(bytes), { headers: { "content-type": contentType } }).formData();
  } catch (_error: unknown) {
    return { kind: "unreadable" };
  }
  const entries: SendEntry[] = [];
  // Widened on purpose: the DOM and Bun typings disagree on the entry type, so each
  // value is narrowed by what it is rather than by what either typing claims.
  const values: Iterable<unknown> = form.values();
  for (const value of values) {
    if (!(value instanceof File)) continue;
    // A part sent without a file name arrives with none; it has no draft path.
    const name = typeof value.name === "string" && value.name !== "" ? value.name : null;
    entries.push({ path: name, bytes: new Uint8Array(await value.arrayBuffer()), symlink: false });
  }
  const named = entries.flatMap((entry) => (entry.path === null ? [] : [entry.path]));
  return { kind: "ok", entries, duplicates: repeated(named) };
}

/** Read a send as files or a zip; anything else is unreadable. */
export async function parseSend(
  bytes: Uint8Array,
  contentType: string,
  maxUnpackedBytes: number,
): Promise<ParsedSend> {
  if (bytes.byteLength === 0) return { kind: "ok", entries: [], duplicates: [] };
  if (looksLikeZip(bytes, contentType)) {
    const zip = readZip(bytes, maxUnpackedBytes, isIgnored);
    if (zip.kind !== "ok") return zip;
    const entries: SendEntry[] = [...zip.files].map(([path, data]) => ({ path, bytes: data, symlink: false }));
    for (const path of zip.symlinks) entries.push({ path, bytes: new Uint8Array(0), symlink: true });
    // Junk and secrets were not inflated; they come back empty so the answer can name them.
    for (const path of zip.skipped) entries.push({ path, bytes: new Uint8Array(0), symlink: false });
    return { kind: "ok", entries, duplicates: zip.duplicates };
  }
  if (contentType.toLowerCase().startsWith("multipart/form-data")) return parseForm(bytes, contentType);
  return { kind: "unreadable" };
}
