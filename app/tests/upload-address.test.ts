// Asking for an upload address, the events a send records, the
// lease that keeps publishing from landing inside a send and the receive deadline. The
// send's content rules are in upload-route.test.ts.

import { expect, test } from "bun:test";

import { draftLock, draftUpload, publication } from "@/lib/db/schema";
import { uploadAddressTool } from "@/lib/mcp/upload-tools";
import { findDraft } from "@/lib/projects/repo";
import { publishDraftTarget } from "@/lib/publish/draft";
import { uploadDraftPackage } from "@/lib/publish/upload";
import { receiveBody } from "@/lib/uploads/body";
import { claimUpload, touchUpload, withDraftLease } from "@/lib/uploads/repo";

import { startEventRecorder } from "./helpers/event-recorder";
import { answerOf, CLIENT_ID, form, issue, OWNER, send, SLUG, installUploadFixture } from "./helpers/upload-fixture";

const fixture = installUploadFixture();

test("the address names the draft, its expiry and how to send; every call issues a new one", async () => {
  const first = await issue(fixture().version);
  const second = await issue(fixture().version);
  expect(first.text).toContain(`draft version ${fixture().version}`);
  expect(first.text).toContain("multipart/form-data");
  // The stores list the server without the plugin: the answer leans on no skill.
  expect(first.text).not.toContain("skill");
  expect(first.url.startsWith("https://instance.example/api/uploads/")).toBe(true);
  expect(first.token).not.toBe(second.token);
  const rows = await fixture().db.select().from(draftUpload);
  expect(rows).toHaveLength(2);
  // Only the hash is kept: the address can't be read back from the table.
  for (const row of rows) expect(row.tokenHash).not.toBe(first.token);
  const expiry = rows[0]?.expiresAt.getTime() ?? 0;
  expect(Math.round((expiry - Date.now()) / 60_000)).toBe(15);
});

test("refused like a per-file edit: unknown project, published number, no such version", async () => {
  const unknown = await uploadAddressTool(OWNER, CLIENT_ID, "no-such", fixture().version);
  expect(unknown.isError).toBe(true);
  const missing = await uploadAddressTool(OWNER, CLIENT_ID, SLUG, 99);
  expect(missing.text).toContain("No version 99");
  const draft = await findDraft(fixture().project.id);
  if (draft === null) throw new Error("no draft");
  await fixture().db.update(publication).set({ status: "success" });
  const published = await uploadAddressTool(OWNER, CLIENT_ID, SLUG, draft.version);
  expect(published.text).toContain("is published and can't be edited");
  expect(await fixture().db.select().from(draftUpload)).toHaveLength(0);
});

test("one agent call event per send, labelled as the online connection's upload", async () => {
  const recorder = startEventRecorder();
  try {
    const { token } = await issue(fixture().version);
    await send(token, form({ "a.png": "1" }));
    await recorder.drain(1);
    const event = recorder.only("agent_call");
    expect(event.properties).toMatchObject({
      method: "POST /api/uploads/[token]",
      operation: "upload_files",
      connection: "online",
      project_id: fixture().project.id,
      outcome: "ok",
      reason: "",
    });
  } finally {
    recorder.stop();
  }
});

test("a send over the version's space records the limit hit beside its call", async () => {
  const recorder = startEventRecorder();
  try {
    const { token } = await issue(fixture().version);
    const big = new Uint8Array(51 * 1024 * 1024);
    await send(token, new Blob([big]), { "content-type": "multipart/form-data; boundary=x" });
    await recorder.drain(2);
    expect(recorder.only("limit_hit").properties).toMatchObject({ limit: "project_storage" });
    expect(recorder.only("agent_call").properties).toMatchObject({ outcome: "error", reason: "limit" });
  } finally {
    recorder.stop();
  }
});

test("a never-issued address records no event", async () => {
  const recorder = startEventRecorder();
  try {
    const res = await send("never-issued", form({ "a.png": "1" }));
    expect(res.status).toBe(404);
    await recorder.quiet();
    expect(recorder.names()).toEqual([]);
  } finally {
    recorder.stop();
  }
});

test("publishing a draft waits while a send holds its lease", async () => {
  const draft = await findDraft(fixture().project.id);
  if (draft === null) throw new Error("no draft");
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const order: string[] = [];
  const sending = withDraftLease(draft.id, 1_000, async () => {
    await held;
    order.push("send done");
  });
  // Let the send take the lease first.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const publishing = (async () => {
    await publishDraftTarget(fixture().project, draft, null);
    order.push("published");
  })();
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(order).toEqual([]);
  release();
  await Promise.all([sending, publishing]);
  expect(order).toEqual(["send done", "published"]);
});

test("a send that does not arrive in time is cut off as failed, not judged", async () => {
  const stream = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
  const req = new Request("https://instance.example/x", { method: "POST", body: stream });
  const received = await receiveBody(req, 1024, 50);
  expect(received).toEqual({ kind: "failed", why: "timeout" });
});

test("an address whose send failed takes the next send", async () => {
  const { token } = await issue(fixture().version);
  await fixture().db.update(draftUpload).set({ state: "open" });
  const res = await send(token, form({ "a.png": "1" }));
  expect((await answerOf(res)).refused).toBe(false);
});

test("a folder upload into the draft waits while a send holds its lease", async () => {
  const draft = await findDraft(fixture().project.id);
  if (draft === null) throw new Error("no draft");
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const order: string[] = [];
  const sending = withDraftLease(draft.id, 1_000, async () => {
    await held;
    order.push("send done");
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const page = new TextEncoder().encode("<html><body>x</body></html>");
  const uploading = (async () => {
    await uploadDraftPackage(fixture().project, { "index.html": page }, "", null, OWNER);
    order.push("uploaded");
  })();
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(order).toEqual([]);
  release();
  await Promise.all([sending, uploading]);
  expect(order).toEqual(["send done", "uploaded"]);
});

test("a send renews its busy mark; one taken over as stale can't renew it", async () => {
  await issue(fixture().version);
  const [row] = await fixture().db.select().from(draftUpload);
  if (!row) throw new Error("no address");
  const first = await claimUpload(row.id);
  if (first === null) throw new Error("not claimed");
  // A live send renews its mark, so a retry still finds the address busy.
  const renewed = await touchUpload(row.id, first);
  expect(renewed).not.toBeNull();
  expect(await claimUpload(row.id)).toBeNull();
  // A mark that did go stale is taken over, and the old send no longer owns it. The
  // pause keeps the takeover's mark off the first claim's millisecond.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fixture().db.update(draftUpload).set({ busySince: new Date(Date.now() - 10 * 60_000) });
  expect(await claimUpload(row.id)).not.toBeNull();
  expect(await touchUpload(row.id, first)).toBeNull();
});

test("publishing waits while another holder's lease is fresh, and takes over a dead one", async () => {
  const draft = await findDraft(fixture().project.id);
  if (draft === null) throw new Error("no draft");
  // A send's lease, as a live holder keeps it: renewed just now.
  await fixture().db.insert(draftLock).values({ publicationId: draft.id, holder: "send", since: new Date() });
  let published = false;
  const publishing = (async () => {
    await publishDraftTarget(fixture().project, draft, null);
    published = true;
  })();
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(published).toBe(false);
  // The holder stopped renewing long ago: it died, and publish goes ahead.
  await fixture().db.update(draftLock).set({ since: new Date(Date.now() - 2 * 60_000) });
  await publishing;
  expect(published).toBe(true);
});
