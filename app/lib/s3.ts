import { contentTypeFor } from "@/lib/validation";

import type { S3Config } from "@/lib/config";
import { logger } from "@/lib/logger";

// Content-Type knowledge is shared with the validator; re-export so callers
// keep importing it from here.
export { contentTypeFor };

/**
 * Client for a storage bucket. Uses the global `Bun.S3Client` (no import from
 * "bun", which the bundler can't resolve) — the app runs on the Bun runtime.
 * Takes already-parsed settings (so the caller reads env once) plus the bucket,
 * so the caller picks served (sites) vs archived (sources). Credentials are not
 * passed: Bun.S3Client reads them from S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY
 * (falling back to the AWS_* names), so no key is duplicated.
 */
export function getS3Client(env: S3Config, bucket: string): Bun.S3Client {
  return new Bun.S3Client({
    endpoint: env.S3_ENDPOINT,
    bucket,
  });
}

// Bun's S3 client throws an Error carrying an S3 error code; a missing key is the
// normal "nothing here" state for anything serving files, and anything else (auth,
// network) has to surface.
function isMissingKey(e: unknown): boolean {
  return e instanceof Error && "code" in e && e.code === "NoSuchKey";
}

/**
 * One HEAD for existence, size and caching identity together; null = no such key.
 * Shared by every surface that serves stored files — the live site and a version
 * address alike — because `S3File.size` is never fetched and reads NaN.
 */
export async function statOrNull(file: Bun.S3File): Promise<Bun.S3Stats | null> {
  try {
    return await file.stat();
  } catch (e: unknown) {
    if (isMissingKey(e)) return null;
    throw e;
  }
}

/**
 * A path segment that must never reach storage. Keys are literal, but the storage
 * HTTP layer may normalize dot segments, so nothing may climb out of its prefix.
 * Segments arrive URL-decoded, which is why an encoded slash hides inside one.
 */
export function isSuspiciousSegment(segment: string): boolean {
  return (
    segment === "" ||
    segment === "." ||
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("..")
  );
}

/**
 * Whether a request's If-None-Match covers this entity tag. The header may list
 * several, storage tags are strong, and a proxy may add a weak prefix — so the
 * comparison is on the quoted tag itself.
 */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (ifNoneMatch === null) return false;
  return ifNoneMatch
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === etag || tag === "*");
}

export interface UploadObject {
  key: string;
  data: Uint8Array;
  type: string;
}

// Cap concurrent storage operations so a large site can't open thousands of
// sockets at once (throttling / socket exhaustion).
export const S3_CONCURRENCY = 16;

/** Run async tasks with a bounded number in flight; rejects if any task rejects. */
export async function runBounded(tasks: Array<() => Promise<unknown>>, limit: number): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const task = tasks[next++];
      await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

// Storage answers bursts of object calls with SlowDown, and under several large
// batches at once that lasts tens of seconds, so every bulk call is retried with a
// growing, jittered pause (about 20 s in all) rather than failing the whole batch.
export const STORAGE_ATTEMPTS = 8;
// The pause schedule, one object so the test preload can shrink it: a test of storage
// that stays down must not sit out the real minutes of retries.
export const storageRetryPace = { firstPauseMs: 200, maxPauseMs: 5_000 };

/** Pause between attempts. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Run one storage call, retrying a throttled or flaky one before giving up. */
export async function persistently(task: () => Promise<unknown>, attempts: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await task();
      return;
    } catch (e: unknown) {
      if (attempt >= attempts) throw e;
      const wait = Math.min(storageRetryPace.maxPauseMs, storageRetryPace.firstPauseMs * 2 ** (attempt - 1));
      await pause(wait / 2 + Math.random() * (wait / 2));
    }
  }
}

/** Bounded bulk storage calls, each retried: a version of thousands of files must not fail on throttling. */
export async function runStorage(tasks: Array<() => Promise<unknown>>): Promise<void> {
  await runBounded(
    tasks.map((task) => () => persistently(task, STORAGE_ATTEMPTS)),
    S3_CONCURRENCY,
  );
}

// Storage layout per project: the live site under current/, one
// immutable copy per version under versions/<token>/.
export function currentPrefix(project: string): string {
  return `${project}/current/`;
}

export function versionPrefix(project: string, token: string): string {
  return `${project}/versions/${token}/`;
}

// One page at a time keeps memory bounded for projects with many files; we
// delete each page before listing the next.
const LIST_PAGE_SIZE = 1000;
// This runs inside the DELETE request, so it can't loop forever — a runaway
// would time out the handler. Cap the pages (≈1M objects) and log if we hit it;
// the soft-delete still freezes the name, leaving any tail for ops to sweep.
const MAX_DELETE_PAGES = 1000;

/**
 * Delete every object under a prefix (e.g. a project's served files). On a
 * versioned bucket each delete adds a delete-marker, so the address stops
 * serving (GET → 404) while history stays recoverable.
 */
export async function deleteByPrefix(client: Bun.S3Client, prefix: string): Promise<void> {
  // Re-list from the start each round: deletes shift the listing, so paging by
  // startAfter could skip keys. The loop ends when a page comes back empty.
  for (let page = 0; page < MAX_DELETE_PAGES; page++) {
    let keys: string[] = [];
    await persistently(async () => {
      const listing = await client.list({ prefix, maxKeys: LIST_PAGE_SIZE });
      keys = (listing.contents ?? []).map((o) => o.key);
    }, STORAGE_ATTEMPTS);
    if (keys.length === 0) return;
    await runStorage(keys.map((key) => () => client.delete(key)));
  }
  logger.warn("s3.delete_prefix_capped", { prefix, maxPages: MAX_DELETE_PAGES });
}

/**
 * Map unzipped entries to storage objects under a key prefix (ending in "/"):
 * drop directory entries (zero-length keys ending in "/"), set the type.
 */
export function planUploads(
  entries: Record<string, Uint8Array>,
  prefix: string,
): UploadObject[] {
  return Object.entries(entries)
    .filter(([path]) => !path.endsWith("/"))
    .map(([path, data]) => ({ key: `${prefix}${path}`, data, type: contentTypeFor(path) }));
}

// Bounded for the same reason as MAX_DELETE_PAGES: these run inside request
// handlers. ≈1M keys is far beyond any landing site.
const MAX_LIST_PAGES = 1000;

/** Every key under a prefix, paged so memory stays bounded per round-trip. */
export async function listKeys(client: Bun.S3Client, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let startAfter: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const after = startAfter;
    let batch: string[] = [];
    await persistently(async () => {
      const listing = await client.list({ prefix, maxKeys: LIST_PAGE_SIZE, startAfter: after });
      batch = (listing.contents ?? []).map((o) => o.key);
    }, STORAGE_ATTEMPTS);
    keys.push(...batch);
    if (batch.length < LIST_PAGE_SIZE) return keys;
    startAfter = batch[batch.length - 1];
  }
  logger.warn("s3.list_prefix_capped", { prefix, maxPages: MAX_LIST_PAGES });
  return keys;
}

/** Every object under a prefix with what identifies its bytes. */
export async function listEntries(
  client: Bun.S3Client,
  prefix: string,
): Promise<{ key: string; eTag: string; size: number }[]> {
  const entries: { key: string; eTag: string; size: number }[] = [];
  let startAfter: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const listing = await client.list({ prefix, maxKeys: LIST_PAGE_SIZE, startAfter });
    const batch = (listing.contents ?? []).map((o) => ({
      key: o.key,
      // A store that leaves the entity tag out still dates each write, so an edit
      // that keeps the size still moves the draft's stamp.
      eTag: o.eTag ?? `modified:${o.lastModified ?? ""}`,
      size: o.size ?? 0,
    }));
    entries.push(...batch);
    if (batch.length < LIST_PAGE_SIZE) return entries;
    startAfter = batch[batch.length - 1]?.key;
  }
  logger.warn("s3.list_prefix_capped", { prefix, maxPages: MAX_LIST_PAGES });
  return entries;
}

/**
 * Delete everything under a prefix that the set just written does not contain.
 * Always after the writes, never before: a reader of the prefix must not see a file
 * missing that the new set also has. Shared by the two ways a prefix is set —
 * replaced from bytes and synced from another prefix.
 */
async function pruneStale(
  client: Bun.S3Client,
  prefix: string,
  wanted: Set<string>,
): Promise<void> {
  const stale = (await listKeys(client, prefix)).filter((key) => !wanted.has(key));
  await runStorage(stale.map((key) => () => client.delete(key)));
}

/**
 * Make a prefix hold exactly these objects and nothing else (a folder
 * upload states the draft's whole content).
 *
 * An empty set is a legal instruction here, unlike syncPrefix: a package whose every
 * file sits under its built-site root leaves the sources side of the version with
 * nothing in it, and the upload that says so has to be able to clear what the last
 * one put there. The caller states the content; this only makes storage agree.
 */
export async function replacePrefix(
  client: Bun.S3Client,
  prefix: string,
  objects: UploadObject[],
): Promise<void> {
  await runStorage(objects.map((o) => () => client.write(o.key, o.data, { type: o.type })));
  await pruneStale(client, prefix, new Set(objects.map((o) => o.key)));
}

/**
 * Make the destination prefix mirror the source one (rollback: a version's
 * files become the live site). Copies run inside storage via S3File bodies;
 * stale destination keys are deleted only after every write landed, so the
 * served site never has a missing-file window.
 */
export async function syncPrefix(
  client: Bun.S3Client,
  fromPrefix: string,
  toPrefix: string,
): Promise<void> {
  const sourceKeys = await listKeys(client, fromPrefix);
  // A version always has files (publish writes them before the row becomes
  // reachable) — an empty source means something is broken; wiping the live
  // site would turn that into a silent outage.
  if (sourceKeys.length === 0) {
    throw new Error(`Refusing to sync from empty prefix "${fromPrefix}"`);
  }
  const paths = sourceKeys.map((key) => key.slice(fromPrefix.length));
  await runStorage(
    paths.map(
      (path) => () =>
        client.write(`${toPrefix}${path}`, client.file(`${fromPrefix}${path}`), {
          type: contentTypeFor(path),
        }),
    ),
  );
  await pruneStale(client, toPrefix, new Set(paths.map((path) => `${toPrefix}${path}`)));
}

/**
 * Copy every object under one prefix to another (a new draft starts as
 * a byte-for-byte copy of its parent version). Copies run inside storage via
 * S3File bodies; the destination is a fresh version prefix, so nothing is
 * deleted. Binaries survive because bytes are copied, not re-encoded. An empty
 * source is a no-op — the caller only copies from a published version, which
 * always has files, but an empty parent must not raise here (unlike syncPrefix,
 * this never wipes a live site).
 */
export async function copyPrefix(
  client: Bun.S3Client,
  fromPrefix: string,
  toPrefix: string,
): Promise<void> {
  const sourceKeys = await listKeys(client, fromPrefix);
  const paths = sourceKeys.map((key) => key.slice(fromPrefix.length));
  await runStorage(
    paths.map(
      (path) => () =>
        client.write(`${toPrefix}${path}`, client.file(`${fromPrefix}${path}`), {
          type: contentTypeFor(path),
        }),
    ),
  );
}
