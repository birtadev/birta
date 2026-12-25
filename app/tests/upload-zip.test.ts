import { expect, test } from "bun:test";
import { zipSync } from "fflate";

import { readZip } from "@/lib/uploads/zip";

const enc = new TextEncoder();
const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;

/** Offsets of every local and central header in a zip, to forge their fields. */
function headers(zip: Uint8Array): { local: number[]; central: number[] } {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const local: number[] = [];
  const central: number[] = [];
  for (let at = 0; at + 4 <= zip.byteLength; at += 1) {
    const sig = view.getUint32(at, true);
    if (sig === LOCAL_SIGNATURE) local.push(at);
    if (sig === CENTRAL_SIGNATURE) central.push(at);
  }
  return { local, central };
}

test("an entry that under-declares its size inflates no further than declared", () => {
  const zip = zipSync({ "a.bin": new Uint8Array(1_000_000) }, { level: 9 });
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const { local, central } = headers(zip);
  for (const at of local) view.setUint32(at + 22, 100, true);
  for (const at of central) view.setUint32(at + 24, 100, true);
  const read = readZip(zip, 1_000, () => false);
  expect(read.kind).toBe("ok");
  if (read.kind !== "ok") return;
  expect(read.files.get("a.bin")?.byteLength).toBe(100);
});

test("entries that together declare more than the ceiling are refused before any is inflated", () => {
  const zip = zipSync({ "a.bin": new Uint8Array(400), "b.bin": new Uint8Array(400), "c.bin": new Uint8Array(400) });
  const { local } = headers(zip);
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Break the first entry's deflate stream: inflating it would make the archive unreadable.
  const first = local[0] ?? 0;
  const dataAt = first + 30 + view.getUint16(first + 26, true) + view.getUint16(first + 28, true);
  zip.fill(0xff, dataAt, dataAt + 4);
  expect(readZip(zip, 1_000, () => false).kind).toBe("too-large");
});

test("a symlink whose name has a byte 0x80–0x9F without the UTF-8 flag is still found", () => {
  const zip = zipSync({
    "a.png": enc.encode("1"),
    "l_nk.png": [enc.encode("/etc/passwd"), { os: 3, attrs: 0o120777 << 16 }],
  });
  // Swap the placeholder byte for 0x80 in every copy of the name.
  const marker = enc.encode("l_nk.png");
  for (let at = 0; at + marker.length <= zip.byteLength; at += 1) {
    if (marker.every((byte, i) => zip[at + i] === byte)) zip[at + 1] = 0x80;
  }
  const read = readZip(zip, 1_000, () => false);
  expect(read.kind).toBe("ok");
  if (read.kind !== "ok") return;
  const name = `l${String.fromCharCode(0x80)}nk.png`;
  expect(read.symlinks.has(name)).toBe(true);
  expect(read.files.has(name)).toBe(false);
  expect([...read.files.keys()]).toEqual(["a.png"]);
});
