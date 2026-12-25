// How often one account may upload, and what a send that changes nothing costs.

import { afterEach, expect, spyOn, test } from "bun:test";

import { uploadAddressTool } from "@/lib/mcp/upload-tools";
import { createProject } from "@/lib/projects/repo";
import { uploadDraftPackage } from "@/lib/publish/upload";

import { answerOf, CLIENT_ID, draftFile, form, issue, OWNER, send, SLUG, installUploadFixture } from "./helpers/upload-fixture";
import { seedUser } from "./helpers/test-db";

const fixture = installUploadFixture();
const HOUR_MS = 3_600_000;
const realNow = Date.now;

afterEach(() => {
  Date.now = realNow;
});

/** Ask for one address as the owner; whether it was refused, and the words. */
async function ask(): Promise<{ text: string; isError: boolean }> {
  return uploadAddressTool(OWNER, CLIENT_ID, SLUG, fixture().version);
}

test("the hour's limit refuses the next address and lets go once the hour has passed", async () => {
  process.env.UPLOAD_MAX_PER_HOUR = "2";
  await issue(fixture().version);
  await issue(fixture().version);
  const refused = await ask();
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("2 uploads per hour");
  const later = realNow() + HOUR_MS + 1_000;
  Date.now = () => later;
  expect((await ask()).isError).toBe(false);
});

test("the day's limit holds after the hour has passed", async () => {
  process.env.UPLOAD_MAX_PER_DAY = "2";
  await issue(fixture().version);
  await issue(fixture().version);
  const later = realNow() + HOUR_MS + 1_000;
  Date.now = () => later;
  const refused = await ask();
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("2 uploads per 24 hours");
});

test("a call the hour refuses does not spend the day's limit", async () => {
  process.env.UPLOAD_MAX_PER_HOUR = "1";
  process.env.UPLOAD_MAX_PER_DAY = "2";
  await issue(fixture().version);
  expect((await ask()).isError).toBe(true);
  const later = realNow() + HOUR_MS + 1_000;
  Date.now = () => later;
  expect((await ask()).isError).toBe(false);
});

test("one account's limit covers its projects and leaves other accounts alone", async () => {
  process.env.UPLOAD_MAX_PER_HOUR = "1";
  await issue(fixture().version);
  const page = { "index.html": new TextEncoder().encode("<p>x</p>") };
  const second = await createProject(OWNER, { name: "Second", slug: "second" });
  await uploadDraftPackage(second, page, "", null, OWNER);
  expect((await uploadAddressTool(OWNER, CLIENT_ID, "second", 1)).isError).toBe(true);

  await seedUser(fixture().db, "u2", "u2@example.com");
  const other = await createProject("u2", { name: "Other", slug: "other" });
  await uploadDraftPackage(other, page, "", null, "u2");
  expect((await uploadAddressTool("u2", CLIENT_ID, "other", 1)).isError).toBe(false);
});

test("a send writes only the files that differ and still answers for all of them", async () => {
  const sources = fixture().store.buckets.get("sources");
  if (sources === undefined) throw new Error("no sources bucket");
  const { token } = await issue(fixture().version);
  const writes = spyOn(sources, "set");
  const body = await answerOf(await send(token, form({ "index.html": "<p>hi</p>\n", "images/old.png": "new" })));
  expect(writes.mock.calls.map(([key]) => key.split("/").slice(3).join("/"))).toEqual(["images/old.png"]);
  expect(body.written).toHaveLength(2);
  expect(await draftFile(fixture(), "images/old.png")).toBe("new");
});

test("a send that changes nothing stores nothing", async () => {
  const sources = fixture().store.buckets.get("sources");
  if (sources === undefined) throw new Error("no sources bucket");
  const { token } = await issue(fixture().version);
  const writes = spyOn(sources, "set");
  const res = await send(token, form({ "index.html": "<p>hi</p>\n" }));
  expect(res.status).toBe(200);
  expect(writes).toHaveBeenCalledTimes(0);
});

test("sending a file again repairs a served copy that fell behind its source", async () => {
  const served = fixture().store.buckets.get("sites");
  const key = [...(served?.keys() ?? [])].find((k) => k.endsWith("/images/old.png"));
  if (served === undefined || key === undefined) throw new Error("no served copy");
  served.set(key, new TextEncoder().encode("stale"));
  const { token } = await issue(fixture().version);
  await send(token, form({ "images/old.png": "old" }));
  expect(new TextDecoder().decode(served.get(key))).toBe("old");
});
