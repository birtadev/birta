// Per-file access to a stored version, for the online MCP edits and
// the archive download. One layout rule: a version's
// sources always live in the sources bucket under their package paths, and the
// files under its site root are mirrored into the sites bucket with the root
// stripped — so reads have exactly one place to look and the served copy of a
// draft (its preview) stays current as it is edited.

import { isTextPath, siteRootPrefix } from "@/lib/validation";

import { getS3Config } from "@/lib/config";
import { logger } from "@/lib/logger";
import { encodeBinary } from "@/lib/projects/binary-text";
import { contentTypeFor, getS3Client, listKeys, runStorage, versionPrefix } from "@/lib/s3";

import type { Project, VersionRow } from "./repo";

// The stored version a file operation works on: the project address its keys are
// built from, plus where its site sits inside the package.
export interface VersionTarget {
  projectSlug: string;
  token: string;
  siteRoot: string;
}

/** Build the storage handle for a project's version row — one place assembles it. */
export function versionTarget(project: Project, version: VersionRow): VersionTarget {
  return { projectSlug: project.slug, token: version.token, siteRoot: version.siteRoot };
}

// One stored source object located for reading: its package path and its key.
interface VersionObject {
  path: string;
  key: string;
}

/** Locate a stored version's sources — the sources bucket holds them all, at their package paths. */
async function listVersionObjects(target: VersionTarget): Promise<VersionObject[]> {
  const s3 = getS3Config();
  const sources = getS3Client(s3, s3.S3_SOURCES_BUCKET);
  const prefix = versionPrefix(target.projectSlug, target.token);
  const keys = await listKeys(sources, prefix);
  return keys.map((key) => ({ path: key.slice(prefix.length), key }));
}

/**
 * A stored version's sources as raw bytes keyed by package path, for downloading
 * them as one archive. Every file is read in full — text and binary
 * alike — so the archive is byte-for-byte what was published.
 */
export async function collectVersionArchive(
  target: VersionTarget,
): Promise<Record<string, Uint8Array>> {
  const s3 = getS3Config();
  const sources = getS3Client(s3, s3.S3_SOURCES_BUCKET);
  const objects = await listVersionObjects(target);
  const files: Record<string, Uint8Array> = {};
  await runStorage(
    objects.map(({ path, key }) => async () => {
      files[path] = new Uint8Array(await sources.file(key).arrayBuffer());
    }),
  );
  return files;
}

/**
 * Everything a version stores, keyed by package path — its sources plus the served
 * set, put back under the site root it was stripped of. This is the package as it
 * was handed over, which is what validation and publishing have to judge: a built
 * version keeps its site only in the served bucket, so reading the
 * sources alone would look like a package with no start page in it.
 */
export async function collectVersionPackage(
  target: VersionTarget,
): Promise<Record<string, Uint8Array>> {
  const files = await collectVersionArchive(target);
  const rootPrefix = siteRootPrefix(target.siteRoot);
  // With no declared site root the two buckets hold the same files, so the sources
  // read above is already the whole package.
  if (rootPrefix === "") return files;

  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const prefix = versionPrefix(target.projectSlug, target.token);
  const keys = await listKeys(sites, prefix);
  await runStorage(
    keys.map((key) => async () => {
      const relative = key.slice(prefix.length);
      // The sources side already holding this very path means the row's site root
      // and what storage holds disagree — an upload whose row update did not land.
      // Counting the file twice would weigh the version at double and could let a package
      // that is not what the row describes through validation, so the served copy is left
      // out: the assembled package then misses its start page and the publish is refused
      // until the next upload sets both halves.
      if (relative in files) {
        logger.warn("version_package.layout_mismatch", {
          projectSlug: target.projectSlug,
          token: target.token,
          path: relative,
        });
        return;
      }
      files[`${rootPrefix}${relative}`] = new Uint8Array(await sites.file(key).arrayBuffer());
    }),
  );
  return files;
}

// One file of a version located for a single-file operation: its
// sources copy, the served copy when the path sits under the site root, the
// Content-Type to store it with, and whether its bytes are binary (so the online
// MCP surface encodes them on the way out and decodes them on the way in).
interface FilePlacement {
  sources: { client: Bun.S3Client; key: string };
  served: { client: Bun.S3Client; key: string } | null;
  type: string;
  binary: boolean;
}

/**
 * Map a package path to its storage locations. Sources are authoritative and
 * always written; the served mirror only exists for paths under the site root,
 * which is what the address and the version's preview read — so a draft edited
 * one file at a time lands exactly where a published snapshot would.
 */
function placeVersionFile(target: VersionTarget, path: string): FilePlacement {
  const s3 = getS3Config();
  const prefix = versionPrefix(target.projectSlug, target.token);
  const rootPrefix = siteRootPrefix(target.siteRoot);
  const served =
    rootPrefix === "" || path.startsWith(rootPrefix)
      ? {
          client: getS3Client(s3, s3.S3_BUCKET),
          key: `${prefix}${path.slice(rootPrefix.length)}`,
        }
      : null;
  return {
    sources: { client: getS3Client(s3, s3.S3_SOURCES_BUCKET), key: `${prefix}${path}` },
    served,
    type: contentTypeFor(path),
    binary: !isTextPath(path),
  };
}

/** The paths of a version's files — content-free, stable order. */
export async function listVersionPaths(target: VersionTarget): Promise<string[]> {
  const objects = await listVersionObjects(target);
  return objects.map((o) => o.path).sort((a, b) => a.localeCompare(b));
}

// One file read for the online MCP: the file's content as text, or
// missing. A binary file's content is its encoded representation —
// every file reads as text, so one line-window path serves them all.
export type VersionFileRead = { kind: "text"; text: string } | { kind: "missing" };

/** Read one file of a version as the text a client reads and edits. */
export async function readVersionFile(
  target: VersionTarget,
  path: string,
): Promise<VersionFileRead> {
  const place = placeVersionFile(target, path);
  const file = place.sources.client.file(place.sources.key);
  if (!(await file.exists())) return { kind: "missing" };
  // Storage always holds real bytes; encoding happens here, at the channel edge.
  if (place.binary) {
    return { kind: "text", text: encodeBinary(new Uint8Array(await file.arrayBuffer())) };
  }
  return { kind: "text", text: await file.text() };
}

/**
 * One file's stored bytes, or null when it is not there — what a send to the upload
 * address snapshots before overwriting, so a failed send can be put back.
 */
export async function readVersionBytes(target: VersionTarget, path: string): Promise<Uint8Array | null> {
  const place = placeVersionFile(target, path);
  const file = place.sources.client.file(place.sources.key);
  if (!(await file.exists())) return null;
  return new Uint8Array(await file.arrayBuffer());
}

/** Whether the copy the draft is served from holds exactly these bytes; true for a path that has none. */
export async function servedCopyMatches(target: VersionTarget, path: string, data: Uint8Array): Promise<boolean> {
  const { served } = placeVersionFile(target, path);
  if (served === null) return true;
  const file = served.client.file(served.key);
  return (await file.exists()) && Buffer.compare(new Uint8Array(await file.arrayBuffer()), data) === 0;
}

/** True when the file exists in the version — used to word create-vs-overwrite and moves. */
export async function versionFileExists(target: VersionTarget, path: string): Promise<boolean> {
  const place = placeVersionFile(target, path);
  return place.sources.client.file(place.sources.key).exists();
}

/** Create or overwrite one file of a draft, in both of its placements. */
export async function writeVersionFile(
  target: VersionTarget,
  path: string,
  data: Uint8Array,
): Promise<void> {
  const place = placeVersionFile(target, path);
  await place.sources.client.write(place.sources.key, data, { type: place.type });
  if (place.served) await place.served.client.write(place.served.key, data, { type: place.type });
}

/** Delete one file of a draft from both of its placements. */
export async function deleteVersionFile(target: VersionTarget, path: string): Promise<void> {
  const place = placeVersionFile(target, path);
  await place.sources.client.delete(place.sources.key);
  if (place.served) await place.served.client.delete(place.served.key);
}

/**
 * Rename or move one file of a draft: the bytes are written to the
 * destination's placements before the source's are dropped, so a move never
 * leaves the served site without the file. Binaries survive — bytes are copied,
 * not re-encoded. Dropping the source is best-effort: the move already landed
 * once the write above succeeded, so a failed delete only leaves the bytes
 * duplicated at the old path rather than losing the file — logged, not thrown.
 */
export async function moveVersionFile(
  target: VersionTarget,
  fromPath: string,
  toPath: string,
): Promise<void> {
  const from = placeVersionFile(target, fromPath);
  const bytes = new Uint8Array(await from.sources.client.file(from.sources.key).arrayBuffer());
  await writeVersionFile(target, toPath, bytes);
  try {
    await from.sources.client.delete(from.sources.key);
    if (from.served) await from.served.client.delete(from.served.key);
  } catch (e: unknown) {
    logger.warn("move_version_file.source_cleanup_failed", {
      projectSlug: target.projectSlug,
      token: target.token,
      path: fromPath,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
