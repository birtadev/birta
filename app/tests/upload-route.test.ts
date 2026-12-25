// Sending files to a draft's upload address: what lands in the draft,
// what is refused file by file and as a whole, and how the address's life — expiry,
// one send, a repeat, a send already in progress — shows in the answer.

import { expect, test } from "bun:test";

import { eq } from "drizzle-orm";
import { zipSync } from "fflate";

import { draftUpload } from "@/lib/db/schema";
import { findDraft } from "@/lib/projects/repo";

import { answerOf, draftFile, form, issue, send, installUploadFixture } from "./helpers/upload-fixture";

const fixture = installUploadFixture();
const enc = new TextEncoder();

/** The address row behind a token's send, for asserting its state. */
async function addressState(): Promise<string | undefined> {
  const [row] = await fixture().db.select({ state: draftUpload.state }).from(draftUpload);
  return row?.state;
}

test("files sent as form parts land at their paths; other draft files stay", async () => {
  const { token } = await issue(fixture().version);
  const res = await send(token, form({ "images/logo.png": "PNG1", "images/old.png": "new" }));
  expect(res.status).toBe(200);
  const body = await answerOf(res);
  expect(body.refused).toBe(false);
  expect(body.written).toEqual([
    { path: "images/logo.png", bytes: 4 },
    { path: "images/old.png", bytes: 3 },
  ]);
  expect(await draftFile(fixture(), "images/logo.png")).toBe("PNG1");
  expect(await draftFile(fixture(), "images/old.png")).toBe("new");
  expect(await draftFile(fixture(), "index.html")).toBe("<p>hi</p>\n");
  expect(await addressState()).toBe("used");
  const draft = await findDraft(fixture().project.id);
  expect(draft?.editedAt).not.toBeNull();
});

test("a zip's archive paths are draft paths; folder entries carry nothing", async () => {
  const { token } = await issue(fixture().version);
  const zip = zipSync({ "fonts/": new Uint8Array(0), "fonts/a.woff2": enc.encode("W"), "about.html": enc.encode("A") });
  const body = await answerOf(await send(token, new Blob([zip]), { "content-type": "application/zip" }));
  expect(body.written).toEqual([
    { path: "fonts/a.woff2", bytes: 1 },
    { path: "about.html", bytes: 1 },
  ]);
  expect(await draftFile(fixture(), "fonts/a.woff2")).toBe("W");
});

test("paths differing only in case are different files", async () => {
  const { token } = await issue(fixture().version);
  const body = await answerOf(await send(token, form({ "Logo.png": "a", "logo.png": "b" })));
  expect(body.refused).toBe(false);
  expect(await draftFile(fixture(), "Logo.png")).toBe("a");
  expect(await draftFile(fixture(), "logo.png")).toBe("b");
});

test("bad files are named with a reason while the good ones are written", async () => {
  const { token } = await issue(fixture().version);
  const data = form({ "ok.png": "1", "tool.exe": "2", "../escape.png": "3" });
  data.append("file", new Blob(["4"]));
  const body = await answerOf(await send(token, data));
  expect(body.refused).toBe(false);
  expect(body.written).toEqual([{ path: "ok.png", bytes: 1 }]);
  const rejected = body.rejected;
  if (!Array.isArray(rejected)) throw new Error("rejected is not a list");
  expect(rejected.map((r: { path: string }) => r.path).sort()).toEqual(["", "../escape.png", "tool.exe"]);
});

test("junk and secrets are left out with one summary line", async () => {
  const { token } = await issue(fixture().version);
  const body = await answerOf(await send(token, form({ ".env": "SECRET=1", "node_modules/x.js": "x", "a.png": "1" })));
  expect(body.written).toEqual([{ path: "a.png", bytes: 1 }]);
  expect(body.excluded).toContain("Left out 2");
  expect(await draftFile(fixture(), ".env")).toBeUndefined();
});

test("a symlink inside a zip is refused as an unsafe path", async () => {
  const { token } = await issue(fixture().version);
  const zip = zipSync({
    "a.png": enc.encode("1"),
    "link.png": [enc.encode("/etc/passwd"), { os: 3, attrs: 0o120777 << 16 }],
  });
  const body = await answerOf(await send(token, new Blob([zip]), { "content-type": "application/zip" }));
  expect(body.written).toEqual([{ path: "a.png", bytes: 1 }]);
  expect(body.rejected).toEqual([{ path: "link.png", reason: "that path can't be used: it is a link to another file" }]);
  expect(await draftFile(fixture(), "link.png")).toBeUndefined();
});

test("all files rejected: refused as not passing the checks, draft untouched, address used", async () => {
  const { token } = await issue(fixture().version);
  const res = await send(token, form({ "tool.exe": "x" }));
  const body = await answerOf(res);
  expect(res.status).toBe(422);
  expect(body.reason).toBe("validation_failed");
  expect(await draftFile(fixture(), "tool.exe")).toBeUndefined();
  expect(await addressState()).toBe("used");
});

test("duplicate paths, an empty send and an unreadable one are refused whole", async () => {
  const dup = await issue(fixture().version);
  const zip = zipSync({ "a.png": enc.encode("1") });
  // fflate keeps one entry per name, so the duplicate is made by repeating a form part.
  const twice = form({ "a.png": "1" });
  twice.append("file", new Blob([zip]), "a.png");
  const dupBody = await answerOf(await send(dup.token, twice));
  expect(dupBody.reason).toBe("validation_failed");
  expect(dupBody.text).toContain("a.png");

  const empty = await issue(fixture().version);
  expect((await answerOf(await send(empty.token, new FormData()))).reason).toBe("validation_failed");

  const junk = await issue(fixture().version);
  const res = await send(junk.token, "just text", { "content-type": "text/plain" });
  expect((await answerOf(res)).reason).toBe("validation_failed");
  expect(await draftFile(fixture(), "a.png")).toBeUndefined();
});

test("more files than a package may hold: too many at once", async () => {
  process.env.MAX_FILE_COUNT = "2";
  const { token } = await issue(fixture().version);
  const res = await send(token, form({ "a.png": "1", "b.png": "2", "c.png": "3" }));
  const body = await answerOf(res);
  expect(res.status).toBe(413);
  expect(body.reason).toBe("too_many");
  expect(body.text).toContain("2-file limit");
});

test("a zip unpacking past the version's space is refused before inflating", async () => {
  const { token } = await issue(fixture().version);
  const zeros = new Uint8Array(26 * 1024 * 1024);
  const zip = zipSync({ "a.png": zeros, "b.png": zeros }, { level: 9 });
  const body = await answerOf(await send(token, new Blob([zip]), { "content-type": "application/zip" }));
  expect(body.reason).toBe("limit");
  expect(body.text).toContain("50 MB");
  expect(await addressState()).toBe("used");
});

test("a send bigger than the version's space is cut off while it arrives", async () => {
  const { token } = await issue(fixture().version);
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1;
      if (sent > 80) controller.close();
      else controller.enqueue(chunk);
    },
  });
  const res = await send(token, stream, { "content-type": "multipart/form-data; boundary=x" });
  expect((await answerOf(res)).reason).toBe("limit");
  // Abandoned at the ceiling, not read to the end.
  expect(sent).toBeLessThan(80);
});

test("a never-issued address answers 404 with no fields", async () => {
  const res = await send("not-a-real-token", form({ "a.png": "1" }));
  expect(res.status).toBe(404);
  expect(await res.text()).toBe("");
});

test("an expired address asks for a new one and writes nothing", async () => {
  const { token } = await issue(fixture().version);
  await fixture().db.update(draftUpload).set({ expiresAt: new Date(Date.now() - 1000) });
  const body = await answerOf(await send(token, form({ "a.png": "1" })));
  expect(body.reason).toBe("wrong_state");
  expect(body.text).toContain("expired");
  expect(await draftFile(fixture(), "a.png")).toBeUndefined();
});

test("a used address replays its answer as a repeat without reading the new send", async () => {
  const { token } = await issue(fixture().version);
  const first = await answerOf(await send(token, form({ "a.png": "1" })));
  const again = await send(token, form({ "b.png": "2" }));
  const body = await answerOf(again);
  expect(again.status).toBe(200);
  expect(body.repeat).toBe(true);
  expect(body.written).toEqual(first.written);
  expect(await draftFile(fixture(), "b.png")).toBeUndefined();
});

test("a second send while one is being received is told the address is busy", async () => {
  const { token } = await issue(fixture().version);
  await fixture().db.update(draftUpload).set({ state: "busy", busySince: new Date() });
  const res = await send(token, form({ "a.png": "1" }));
  expect(res.status).toBe(409);
  expect((await answerOf(res)).reason).toBe("busy");
});

test("a draft published after the address was issued: refused like an edit, address kept", async () => {
  const { token } = await issue(fixture().version);
  const draft = await findDraft(fixture().project.id);
  if (draft === null) throw new Error("no draft");
  const { publication } = await import("@/lib/db/schema");
  await fixture().db.update(publication).set({ status: "success" }).where(eq(publication.id, draft.id));
  const body = await answerOf(await send(token, form({ "a.png": "1" })));
  expect(body.reason).toBe("wrong_state");
  expect(body.text).toContain("is published and can't be edited");
  expect(await addressState()).toBe("open");
});

test("a storage failure puts every path back, answers failed and keeps the address", async () => {
  const { token } = await issue(fixture().version);
  const sources = fixture().store.buckets.get("sources");
  if (!sources) throw new Error("no sources bucket");
  const realSet = sources.set.bind(sources);
  sources.set = (key: string, value: Uint8Array) => {
    if (key.endsWith("/boom.png")) throw new Error("disk full");
    return realSet(key, value);
  };
  const res = await send(token, form({ "index.html": "<p>hi</p>\n", "images/old.png": "replaced", "boom.png": "x", "new.png": "n" }));
  sources.set = realSet;
  const body = await answerOf(res);
  expect(res.status).toBe(503);
  expect(await draftFile(fixture(), "index.html")).toBe("<p>hi</p>\n");
  expect(body.reason).toBe("failed");
  expect(await draftFile(fixture(), "images/old.png")).toBe("old");
  expect(await draftFile(fixture(), "new.png")).toBeUndefined();
  expect(await addressState()).toBe("open");
  // A file that fails for good is retried with growing pauses before the send gives up.
}, 20_000);

test("a throttled storage is retried: the send lands whole", async () => {
  const { token } = await issue(fixture().version);
  const sources = fixture().store.buckets.get("sources");
  if (!sources) throw new Error("no sources bucket");
  const realSet = sources.set.bind(sources);
  const failures = new Map<string, number>();
  // Every file is refused twice before the storage takes it, like a SlowDown burst.
  sources.set = (key: string, value: Uint8Array) => {
    const seen = failures.get(key) ?? 0;
    if (seen < 2) {
      failures.set(key, seen + 1);
      throw new Error("Please reduce your request rate.");
    }
    return realSet(key, value);
  };
  const files: Record<string, string> = {};
  for (let i = 0; i < 20; i++) files[`c/${i}.css`] = `a{}/*${i}*/`;
  const res = await send(token, form(files));
  sources.set = realSet;
  expect(res.status).toBe(200);
  expect(await draftFile(fixture(), "c/19.css")).toBe("a{}/*19*/");
}, 20_000);

test("putting a failed send back outlasts a throttled storage", async () => {
  const { token } = await issue(fixture().version);
  const sources = fixture().store.buckets.get("sources");
  if (!sources) throw new Error("no sources bucket");
  const realSet = sources.set.bind(sources);
  const realDelete = sources.delete.bind(sources);
  let boomFailures = 0;
  let refusals = 0;
  // The send fails on one file for good; once its forward attempts are spent the
  // restore begins, and its first few calls are throttled too.
  const restoring = (): boolean => boomFailures >= 6;
  sources.set = (key: string, value: Uint8Array) => {
    if (key.endsWith("/boom.png")) {
      boomFailures++;
      throw new Error("disk full");
    }
    if (restoring() && refusals < 6) {
      refusals++;
      throw new Error("Please reduce your request rate.");
    }
    return realSet(key, value);
  };
  sources.delete = (key: string) => {
    if (restoring() && refusals < 6) {
      refusals++;
      throw new Error("Please reduce your request rate.");
    }
    return realDelete(key);
  };
  const res = await send(token, form({ "images/old.png": "replaced", "boom.png": "x", "new.png": "n" }));
  sources.set = realSet;
  sources.delete = realDelete;
  expect(res.status).toBe(503);
  expect(await draftFile(fixture(), "images/old.png")).toBe("old");
  expect(await draftFile(fixture(), "new.png")).toBeUndefined();
  expect(refusals).toBe(6);
}, 30_000);
