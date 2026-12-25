// The reading half: what the owner sees on the Leads tab,
// what the agent reads through its tools, and the counters both rely on.
//
// The form's title is resolved from the form as it stands now while the composition
// stays frozen — the split everything here rests on — so retitling and deleting a form are
// both asserted here, as is the one-way step from new to seen.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";

import { noSuchLeadMessage, renderLead, renderLeadList, type LeadEntry } from "@/lib/publish";

import * as auth from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { changeForm, declareForm, removeForm } from "@/lib/leads/forms";
import {
  countUnread,

  countsByForm,
  insertLead,
  unreadCountsByProject,
} from "@/lib/leads/lead-repo";
import { LEADS_PAGE, openLead, readLead, readLeads, showLead } from "@/lib/leads/received";
import { getLeadTool, listLeadsTool } from "@/lib/mcp/lead-tools";
import { eventsPage } from "@/lib/projects/events";
import {
  createProject,
  setActivePublication,
} from "@/lib/projects/repo";

// mock.module is global to the whole run and survives mock.restore(), so the real
// module has to be put back by hand or later files import the stub.
const realAuth = { ...auth };

import { DELETE as deleteLeadRoute } from "../app/api/projects/[slug]/leads/[id]/route";
import { DELETE as deleteProjectRoute } from "../app/api/projects/[slug]/route";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const OWNER = "u1";
const OTHER = "u2";
const SLUG = "cake-shop";

const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  LEAD_FORM_MAX_PER_PROJECT: "5",
  LEAD_FORM_MAX_FIELDS: "20",
  LEAD_FORM_MAX_KEY_LENGTH: "64",
  LEAD_FORM_MAX_LABEL_LENGTH: "120",
  LEAD_FORM_MAX_OPTIONS: "30",
  // Read by the project-delete route's storage cleanup.
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let store: MemStore;
let projectId: string;
let proj: { id: string; userId: string };

/** Stub the admin session to a signed-in user id (or null). */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(userId ? { user: { id: userId, email: "u@x.com" } } : null),
      },
    }),
  }));
}

const HOST = `${SLUG}.pages.example`;

const NAME: LeadEntry = { key: "name", type: "short_text", label: "Name", value: "Anna" };
const PHONE: LeadEntry = { key: "phone", type: "phone", value: "+7 900 123-45-67" };
// The form filled in — the fixture for readings that do not care what was submitted.
const SUBMITTED: LeadEntry[] = [NAME, PHONE];

const ctx = (slug: string): { params: Promise<{ slug: string }> } => ({
  params: Promise.resolve({ slug }),
});

const leadCtx = (
  slug: string,
  id: string,
): { params: Promise<{ slug: string; id: string }> } => ({
  params: Promise.resolve({ slug, id }),
});

/** Read a route's JSON body without asserting its shape. */
async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (typeof parsed !== "object" || parsed === null) throw new Error("expected a JSON object");
  return { ...parsed };
}

/**
 * Store one lead directly. Intake is exercised in lead-intake.test.ts; here the rows
 * are the fixture, and writing them straight in keeps each test about one reading.
 */
async function seedLead(formKey: string, fields: LeadEntry[] = SUBMITTED): Promise<string> {
  const row = await insertLead(projectId, formKey, fields, HOST);
  return row.id;
}

/** The same, pinned to a receipt time — the order-sensitive tests set it explicitly. */
async function seedLeadAt(
  formKey: string,
  at: Date,
  fields: LeadEntry[] = SUBMITTED,
): Promise<string> {
  const id = await seedLead(formKey, fields);
  await db.update(schema.lead).set({ createdAt: at }).where(eq(schema.lead.id, id));
  return id;
}

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "u1@example.com");
  await seedUser(db, OTHER, "u2@example.com");
  const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  projectId = project.id;
  proj = { id: project.id, userId: OWNER };
  const version = await recordVersion(project.id, null, "", OWNER, 1024);
  await setActivePublication(project.id, version.id);
  const declared = await declareForm(project.id, "order_cake", "Cake order", [
    { key: "name", type: "short_text", required: true, label: "Name" },
    { key: "phone", type: "phone", required: false },
  ]);
  if (declared.kind !== "declared") throw new Error("form setup failed");
  mockSession(OWNER);
});

afterEach(async () => {
  mock.module("@/lib/auth", () => realAuth);
  restoreS3();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
});

// --- the list --------------------------------------------------------------------

test("leads read newest first, titled by the form as it stands now", async () => {
  // Distinct receipt times: two leads stored in one millisecond share a timestamp,
  // and the tiebreak below it is a random id — so pinning the times is what makes
  // "newest" a fact here rather than a coin toss.
  await seedLeadAt("order_cake", new Date("2026-07-01T10:00:00.000Z"));
  await seedLeadAt("order_cake", new Date("2026-07-01T10:01:00.000Z"), [
    { ...NAME, value: "Peter" },
  ]);

  const page = await readLeads(proj);
  expect(page.leads).toHaveLength(2);
  expect(page.leads[0]?.fields[0]?.value).toBe("Peter"); // newest first
  expect(page.leads[0]?.formLabel).toBe("Cake order");
  expect(page.leads[0]?.formDeleted).toBe(false);
  expect(page.leads[0]?.read).toBe(false);
  expect(page.leads[0]?.host).toBe(HOST);
  expect(page.nextCursor).toBeNull(); // a short page ends the pagination
});

test("retitling a form retitles its leads; deleting it marks them, and keeps them", async () => {
  await seedLead("order_cake");

  const changed = await changeForm(projectId, "order_cake", "Cakes to order", [
    { key: "name", type: "short_text", required: true },
  ]);
  expect(changed.kind).toBe("changed");
  expect((await readLeads(proj)).leads[0]?.formLabel).toBe("Cakes to order");
  // The snapshot is untouched by the change — the label above is the form's, not the
  // lead's copy of it.
  expect((await readLeads(proj)).leads[0]?.fields[0]?.label).toBe("Name");

  expect(await removeForm(projectId, "order_cake")).toEqual({ kind: "deleted" });
  const after = (await readLeads(proj)).leads[0];
  expect(after?.formDeleted).toBe(true);
  expect(after?.formLabel).toBeUndefined();
  expect(after?.form).toBe("order_cake");
});

test("the list narrows to one form and to the leads nobody opened", async () => {
  await seedLead("order_cake");
  const callback = await seedLead("callback", [PHONE]);

  expect((await readLeads(proj, { formKey: "callback" })).leads.map((l) => l.id)).toEqual([
    callback,
  ]);
  await openLead(proj, callback);
  expect((await readLeads(proj, { unreadOnly: true })).leads.map((l) => l.form)).toEqual([
    "order_cake",
  ]);
});

test("a full page hands back a cursor that continues where it stopped", async () => {
  // Distinct receipt times, minutes apart: rapid inserts share a timestamp, and this
  // test is about the order the owner reads, not about the id tiebreak.
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    ids.push(await seedLeadAt("order_cake", new Date(`2026-07-0${i + 1}T10:00:00.000Z`)));
  }

  const first = await readLeads(proj, { limit: 2 });
  expect(first.leads.map((l) => l.id)).toEqual([ids[3], ids[2]]);
  expect(first.nextCursor).not.toBeNull();
  if (first.nextCursor === null) throw new Error("unreachable");

  const second = await readLeads(proj, { limit: 2, before: first.nextCursor });
  expect(second.leads.map((l) => l.id)).toEqual([ids[1], ids[0]]);

  // A full page always offers a cursor — only a short one says the history ended,
  // so walking one page past the oldest lead is a normal, empty answer.
  expect(second.nextCursor).not.toBeNull();
  if (second.nextCursor === null) throw new Error("unreachable");
  expect((await readLeads(proj, { limit: 2, before: second.nextCursor })).leads).toHaveLength(
    0,
  );
});

test("leads that share a receipt time still page without dropping or repeating one", async () => {
  const at = new Date("2026-07-20T10:00:00.000Z");
  const ids = new Set<string>();
  for (let i = 0; i < 4; i++) ids.add(await seedLeadAt("order_cake", at));

  const first = await readLeads(proj, { limit: 2 });
  if (first.nextCursor === null) throw new Error("expected a cursor");
  const second = await readLeads(proj, { limit: 2, before: first.nextCursor });
  const seen = [...first.leads, ...second.leads].map((l) => l.id);
  expect(new Set(seen).size).toBe(4);
  expect(seen.every((id) => ids.has(id))).toBe(true);
});

// --- new → seen -------------------------------------------------------------------

test("opening a lead marks it seen once, and never puts it back", async () => {
  const id = await seedLead("order_cake");
  expect(await countUnread(projectId)).toBe(1);

  const first = await openLead(proj, id);
  expect(first?.marked).toBe(true);
  expect(first?.lead.read).toBe(true);
  expect(await countUnread(projectId)).toBe(0);

  // A second open changes nothing — the timestamp does not move and the counter
  // stays where it is.
  const second = await openLead(proj, id);
  expect(second?.marked).toBe(false);
  expect(second?.lead.read).toBe(true);
  expect(await countUnread(projectId)).toBe(0);
});

test("a hovered link does not open a lead — a prefetch reads it and leaves it new", async () => {
  const id = await seedLead("order_cake");

  // Next fetches the route ahead of the click. The page shows the lead either way, so
  // the only difference this can be caught by is the counter it must not touch.
  const prefetched = await showLead(proj, id, new Headers({ "next-router-prefetch": "1" }));
  expect(prefetched?.lead.id).toBe(id);
  expect(prefetched?.lead.read).toBe(false);
  expect(prefetched?.marked).toBe(false);
  expect(await countUnread(projectId)).toBe(1);

  // Then the owner actually arrives: now it is seen, and once.
  const opened = await showLead(proj, id, new Headers());
  expect(opened?.marked).toBe(true);
  expect(opened?.lead.read).toBe(true);
  expect(await countUnread(projectId)).toBe(0);

  // A prefetch of a lead the project never had is still a miss, not an empty page.
  expect(await showLead(proj, "11111111-2222-3333-4444-555555555555", new Headers({ purpose: "prefetch" }))).toBeNull();
});

test("reading a lead through the agent surface leaves it new", async () => {
  const id = await seedLead("order_cake");
  await readLead(proj, id);
  await listLeadsTool(OWNER, SLUG);
  await getLeadTool(OWNER, SLUG, id);
  expect(await countUnread(projectId)).toBe(1);
});

// --- counters ---------------------------------------------------------------------

test("per-form counts cover the forms that are gone, and the site's own badge", async () => {
  await seedLeadAt("order_cake", new Date("2026-07-01T10:00:00.000Z"));
  const seen = await seedLeadAt("order_cake", new Date("2026-07-02T10:00:00.000Z"));
  // Never declared here — the deleted-form case.
  await seedLeadAt("summer_sale", new Date("2026-07-03T10:00:00.000Z"));
  await openLead(proj, seen);

  const counts = await countsByForm(projectId);
  expect(counts.get("order_cake")).toEqual({ total: 2, unread: 1 });
  expect(counts.get("summer_sale")).toEqual({ total: 1, unread: 1 });

  // What the site list puts on this project's row: the leads nobody has opened.
  expect((await unreadCountsByProject([projectId])).get(projectId)).toBe(2);
});

test("another owner's leads are none of this owner's business", async () => {
  const theirs = await createProject(OTHER, { name: "Theirs", slug: "theirs" });
  const foreign = await insertLead(theirs.id, "order_cake", [NAME], "theirs.pages.example");

  // Counted per project, so a list of this owner's projects never carries theirs.
  expect((await unreadCountsByProject([projectId])).size).toBe(0);
  expect((await unreadCountsByProject([theirs.id])).get(theirs.id)).toBe(1);
  // Scoped by project, so a lead id from elsewhere resolves to nothing.
  expect(await readLead(proj, foreign.id)).toBeNull();
});

// --- the events feed --------------------------------------------------------------

test("a day's leads show up in the project feed as one counted row, without their content", async () => {
  await seedLead("order_cake");
  await seedLead("order_cake");

  const page = await eventsPage(projectId);
  const leadEvent = page.events.find((e) => e.kind === "leads");
  expect(leadEvent).toBeDefined();
  if (leadEvent === undefined || leadEvent.kind !== "leads") throw new Error("unreachable");
  // Both leads of the day through one form stand as a single row.
  expect(leadEvent.count).toBe(2);
  expect(leadEvent.formKey).toBe("order_cake");
  expect(leadEvent.formLabel).toBe("Cake order");
  // Nothing a visitor wrote may appear in the feed at all.
  expect(JSON.stringify(page.events)).not.toContain("Anna");
  // The version that went live is still an event of its own.
  expect(page.events.some((e) => e.kind === "version")).toBe(true);
});

// --- routes ----------------------------------------------------------------------

test("the lead route is owner-scoped and non-probing", async () => {
  const id = await seedLead("order_cake");
  mockSession(OTHER);

  expect(
    (await deleteLeadRoute(new Request("http://app/x", { method: "DELETE" }), leadCtx(SLUG, id)))
      .status,
  ).toBe(404);

  mockSession(null);
  expect(
    (await deleteLeadRoute(new Request("http://app/x", { method: "DELETE" }), leadCtx(SLUG, id)))
      .status,
  ).toBe(401);
  expect((await readLeads(proj)).leads).toHaveLength(1);
});

test("a lead the project never received is a 404 that says which miss it was", async () => {
  const res = await deleteLeadRoute(new Request("http://app/x", { method: "DELETE" }), leadCtx(SLUG, "nope"));
  expect(res.status).toBe(404);
  const body = await bodyOf(res);
  expect(body.code).toBe("no_such_lead");
  expect(body.error).toBe(noSuchLeadMessage("nope"));
});

test("deleting a lead takes it out of the panel for good", async () => {
  const id = await seedLead("order_cake");
  const res = await deleteLeadRoute(
    new Request("http://app/x", { method: "DELETE" }),
    leadCtx(SLUG, id),
  );
  expect(res.status).toBe(200);
  expect((await readLeads(proj)).leads).toHaveLength(0);

  // A second delete finds nothing — the row is gone, not hidden.
  expect(
    (await deleteLeadRoute(new Request("http://app/x", { method: "DELETE" }), leadCtx(SLUG, id)))
      .status,
  ).toBe(404);
});

test("deleting the project deletes its leads with it", async () => {
  await seedLead("order_cake");
  const res = await deleteProjectRoute(new Request("http://app/x", { method: "DELETE" }), ctx(SLUG));
  expect(res.status).toBe(200);
  expect((await readLeads(proj)).leads).toHaveLength(0);
  expect((await unreadCountsByProject([projectId])).size).toBe(0);
});

// --- the agent's reading ---------------------------------------------------------

test("the agent's list and detail print the shared wording", async () => {
  const id = await seedLead("order_cake");

  const listed = await listLeadsTool(OWNER, SLUG);
  const page = await readLeads(proj);
  expect(listed.isError).toBe(false);
  expect(listed.text).toBe(renderLeadList(page.leads, {}));
  // The id is what get_lead takes, so it has to be in the list the model reads.
  expect(listed.text).toContain(id);

  const one = await getLeadTool(OWNER, SLUG, id);
  const lead = await readLead(proj, id);
  expect(lead).not.toBeNull();
  if (lead === null) throw new Error("unreachable");
  expect(one.text).toBe(renderLead(lead));
});

test("the agent is told when its answer is only the newest page, not the whole story", async () => {
  // One more lead than a page holds: "26 leads" would be a lie of omission, and the
  // owner asking how many came in would act on it.
  for (let i = 0; i < LEADS_PAGE + 1; i++) await seedLead("order_cake");

  const listed = await listLeadsTool(OWNER, SLUG);
  expect(listed.text).toContain(`The ${LEADS_PAGE} newest leads`);
  expect(listed.text).toContain("there are more");
  // A page that is the whole story says nothing of the sort.
  const narrowed = await listLeadsTool(OWNER, SLUG, "callback");
  expect(narrowed.text).not.toContain("there are more");
});

test("the agent is told when a project or a lead is not there", async () => {
  const missing = await getLeadTool(OWNER, SLUG, "nope");
  expect(missing.isError).toBe(true);
  expect(missing.text).toBe(noSuchLeadMessage("nope"));

  const foreign = await listLeadsTool(OTHER, SLUG);
  expect(foreign.isError).toBe(true);
});

test("the agent's list narrows to one form and to the unopened leads", async () => {
  await seedLead("order_cake");
  const callback = await seedLead("callback", [PHONE]);

  const onlyCallback = await listLeadsTool(OWNER, SLUG, "callback");
  expect(onlyCallback.text).toContain(callback);
  expect(onlyCallback.text).not.toContain("order_cake");

  await openLead(proj, callback);
  const unread = await listLeadsTool(OWNER, SLUG, undefined, true);
  expect(unread.text).not.toContain(callback);
  expect(unread.text).toContain("order_cake");
});
