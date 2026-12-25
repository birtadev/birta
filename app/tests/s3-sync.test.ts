import { expect, test } from "bun:test";

// No mock.module here on purpose: the file unit-tests the real implementation,
// and module mocks from other files must not be able to swap it out.
import { planUploads, replacePrefix, syncPrefix } from "../lib/s3";

interface FakeCalls {
  writes: Array<{ key: string; from: string }>;
  deletes: string[];
}

/** A minimal in-memory stand-in for Bun.S3Client over a fixed key set. */
function fakeClient(keys: string[]): { client: Bun.S3Client; calls: FakeCalls } {
  const calls: FakeCalls = { writes: [], deletes: [] };
  const client = {
    list: ({ prefix }: { prefix: string }) =>
      Promise.resolve({ contents: keys.filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
    file: (key: string) => ({ sourceKey: key }),
    write: (key: string, body: { sourceKey: string }) => {
      calls.writes.push({ key, from: body.sourceKey });
      return Promise.resolve();
    },
    delete: (key: string) => {
      calls.deletes.push(key);
      return Promise.resolve();
    },
  } as unknown as Bun.S3Client;
  return { client, calls };
}

test("syncPrefix copies the source set and deletes only stale destination keys", async () => {
  const { client, calls } = fakeClient([
    "shop/versions/tok/index.html",
    "shop/versions/tok/style.css",
    "shop/current/index.html",
    "shop/current/old-page.html",
  ]);

  await syncPrefix(client, "shop/versions/tok/", "shop/current/");

  expect(calls.writes.map((w) => w.key).sort()).toEqual([
    "shop/current/index.html",
    "shop/current/style.css",
  ]);
  expect(calls.writes.every((w) => w.from.startsWith("shop/versions/tok/"))).toBe(true);
  expect(calls.deletes).toEqual(["shop/current/old-page.html"]);
});

test("syncPrefix fails closed instead of wiping the destination from an empty source", async () => {
  const { client, calls } = fakeClient(["shop/current/index.html"]);

  await expect(syncPrefix(client, "shop/versions/gone/", "shop/current/")).rejects.toThrow(
    "empty prefix",
  );
  expect(calls.writes).toEqual([]);
  expect(calls.deletes).toEqual([]);
});

// --- replacePrefix (an upload states the draft's whole content) --------

/** A stand-in that records byte writes, for the prefix that is set from bytes. */
function byteClient(keys: string[]): { client: Bun.S3Client; calls: FakeCalls } {
  const calls: FakeCalls = { writes: [], deletes: [] };
  const client = {
    list: ({ prefix }: { prefix: string }) =>
      Promise.resolve({ contents: keys.filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
    write: (key: string) => {
      calls.writes.push({ key, from: "bytes" });
      keys.push(key);
      return Promise.resolve();
    },
    delete: (key: string) => {
      calls.deletes.push(key);
      return Promise.resolve();
    },
  } as unknown as Bun.S3Client;
  return { client, calls };
}

const enc = new TextEncoder();

test("replacePrefix writes the new set and drops only what it no longer holds", async () => {
  const { client, calls } = byteClient([
    "shop/versions/tok/index.html",
    "shop/versions/tok/old-page.html",
    "shop/versions/other/index.html",
  ]);

  await replacePrefix(
    client,
    "shop/versions/tok/",
    planUploads({ "index.html": enc.encode("<h1>new</h1>") }, "shop/versions/tok/"),
  );

  expect(calls.writes.map((w) => w.key)).toEqual(["shop/versions/tok/index.html"]);
  // Only this prefix, and only the file the new content does not have.
  expect(calls.deletes).toEqual(["shop/versions/tok/old-page.html"]);
});

test("replacePrefix takes an empty set as an instruction to hold nothing", async () => {
  // A package whose every file sits under its built-site root leaves the sources
  // side with nothing in it, and the upload that says so has to clear the last one.
  const { client, calls } = byteClient(["shop/versions/tok/src/app.ts"]);

  await replacePrefix(client, "shop/versions/tok/", []);

  expect(calls.writes).toEqual([]);
  expect(calls.deletes).toEqual(["shop/versions/tok/src/app.ts"]);
});
