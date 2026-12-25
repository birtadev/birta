// In-memory stand-in for both storage buckets, faithful enough for the real
// listKeys / syncPrefix / copyPrefix / file() paths the publish, draft and file
// tools exercise. Shared by the MCP tool tests so the mock can't drift between
// them. Snapshots the real module at eval time and restores it on demand.

import { mock } from "bun:test";

import * as s3 from "@/lib/s3";

// The real module captured before any mock replaces it (restoring from the live
// namespace would re-register the active mock instead of the real module).
const realS3 = { ...s3 };
const decoder = new TextDecoder();

// Fixed so cache headers are deterministic across a test run.
const MOCK_LAST_MODIFIED = new Date("2026-07-01T00:00:00Z");

export interface MemStore {
  buckets: Map<string, Map<string, Uint8Array>>;
  // Set to make listing and reading fail, as storage that is down would.
  failReads?: boolean;
  // How many listings were asked for, so a test can tell they were shared.
  listCalls?: number;
  // How long a listing takes to answer, so asks can overlap one in flight.
  listDelayMs?: number;
  // Set to list objects without an entity tag, as some stores do; each is dated by
  // its last write instead.
  noETag?: boolean;
  writtenAt?: Map<string, Date>;
}

/** A fresh empty store for one test. */
export function newStore(): MemStore {
  return { buckets: new Map() };
}

/** Replace getS3Client with an in-memory client backed by `store`. */
export function memS3(store: MemStore): void {
  const bucketFor = (name: string): Map<string, Uint8Array> => {
    const existing = store.buckets.get(name);
    if (existing) return existing;
    const fresh = new Map<string, Uint8Array>();
    store.buckets.set(name, fresh);
    return fresh;
  };
  const clientFor = (bucket: string): object => {
    const objects = bucketFor(bucket);
    return {
      write(key: string, data: Uint8Array | { __key: string }, _opts: { type: string }): Promise<void> {
        // syncPrefix / copyPrefix pass client.file(src) as the body — resolve it.
        const bytes =
          data instanceof Uint8Array ? data : (objects.get(data.__key) ?? new Uint8Array());
        objects.set(key, bytes);
        store.writtenAt ??= new Map();
        store.writtenAt.set(bucket + "/" + key, new Date());
        return Promise.resolve();
      },
      async list({
        prefix,
      }: {
        prefix: string;
      }): Promise<{
        contents: Array<{ key: string; eTag?: string; size: number; lastModified?: string }>;
      }> {
        store.listCalls = (store.listCalls ?? 0) + 1;
        if (store.listDelayMs) await Bun.sleep(store.listDelayMs);
        if (store.failReads) throw new Error("storage is down");
        const matching = [...objects].filter(([key]) => key.startsWith(prefix));
        // The same tag stat() gives, so a listing moves whenever a file's content does.
        return {
          contents: matching.map(([key, data]) =>
            store.noETag
              ? {
                  key,
                  size: data.byteLength,
                  lastModified: (store.writtenAt?.get(bucket + "/" + key) ?? MOCK_LAST_MODIFIED).toISOString(),
                }
              : { key, eTag: `"etag-${key}-${Bun.hash(data).toString(16)}"`, size: data.byteLength },
          ),
        };
      },
      delete(key: string): Promise<void> {
        objects.delete(key);
        return Promise.resolve();
      },
      file(key: string): {
        __key: string;
        text: () => Promise<string>;
        exists: () => Promise<boolean>;
        stat: () => Promise<{ size: number; lastModified: Date; etag: string; type: string }>;
        stream: () => Uint8Array;
        arrayBuffer: () => Promise<ArrayBuffer>;
      } {
        return {
          __key: key,
          text: () =>
            store.failReads
              ? Promise.reject(new Error("storage is down"))
              : Promise.resolve(decoder.decode(objects.get(key) ?? new Uint8Array())),
          exists: () => Promise.resolve(objects.has(key)),
          stat: () => {
            const data = objects.get(key);
            // Mirror Bun's S3 error for a missing key: lib/site/serve.ts drives
            // its 404 path off it, so a fake { size: 0 } would serve an empty 200.
            if (data === undefined) {
              return Promise.reject(
                Object.assign(new Error("The specified key does not exist."), { code: "NoSuchKey" }),
              );
            }
            return Promise.resolve({
              size: data.byteLength,
              lastModified: MOCK_LAST_MODIFIED,
              // Like real storage, the tag changes whenever the content does.
              etag: `"etag-${key}-${Bun.hash(data).toString(16)}"`,
              type: "application/octet-stream",
            });
          },
          // Response accepts the bytes directly; the served path never reads text.
          stream: () => objects.get(key) ?? new Uint8Array(),
          arrayBuffer: () => {
            const b = objects.get(key) ?? new Uint8Array();
            const buf = new ArrayBuffer(b.byteLength);
            new Uint8Array(buf).set(b);
            return Promise.resolve(buf);
          },
        };
      },
    };
  };
  mock.module("@/lib/s3", () => ({
    ...realS3,
    getS3Client: (_env: unknown, bucket: string) => clientFor(bucket),
  }));
}

/** Restore the real S3 module (call in afterEach). */
export function restoreS3(): void {
  mock.module("@/lib/s3", () => realS3);
}
