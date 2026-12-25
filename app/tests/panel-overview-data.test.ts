// The all-projects visitor series, the enriched
// project list, and the overview events feed with its cursor pagination.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";

import { dayKey, shiftDay } from "@/lib/analytics/visitor";
import { visitorSeriesByProject, visitorTotals30d } from "@/lib/analytics/repo";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { declareForm } from "@/lib/leads/forms";
import { insertLead } from "@/lib/leads/lead-repo";
import {
  createDraft,
  createProject,
  listProjects,
  recordPublication,
  setActivePublication,
  softDeleteProject,
} from "@/lib/projects/repo";
import { decodeCursor, eventsPage, EVENTS_PAGE, type SerializedEvent } from "@/lib/projects/events";

import { isDashboardAnalyticsResponse } from "@/lib/analytics/response";
import { isEventsResponse } from "@/lib/projects/events-response";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

/** Parse a route response through the same shape guard the UI uses — no `as` casts. */
async function parseJson<T>(res: Response, guard: (v: unknown) => v is T): Promise<T> {
  const raw: unknown = await res.json();
  if (!guard(raw)) throw new Error("unexpected response shape");
  return raw;
}

const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  // Read when the feed test declares a form to hang its lead events on.
  LEAD_FORM_MAX_PER_PROJECT: "5",
  LEAD_FORM_MAX_FIELDS: "20",
  LEAD_FORM_MAX_KEY_LENGTH: "64",
  LEAD_FORM_MAX_LABEL_LENGTH: "120",
  LEAD_FORM_MAX_OPTIONS: "30",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/** Stub the admin session (resolveOwnerId) for the read APIs. */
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

/** A project with an active publication — a live site. */
async function publishProject(userId: string, name: string): Promise<string> {
  const proj = await createProject(userId, { name: name, slug: name });
  const version = await recordVersion(proj.id, null, "", userId, 1024);
  await setActivePublication(proj.id, version.id);
  return proj.id;
}

async function seedVisits(projectId: string, rows: Array<[string, string]>): Promise<void> {
  await db
    .insert(schema.visitDaily)
    .values(rows.map(([day, visitorHash]) => ({ projectId, day, visitorHash })));
}

beforeEach(async () => {
  savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(VALID_ENV)) process.env[k] = v;
  db = await makeTestDb();
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  mock.module("@/lib/auth", () => ({}));
});

// --- visitorSeriesByProject ---------------------------------------------------

test("visitorSeriesByProject groups by project, gap-fills, and omits visitless projects", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const a = await publishProject("u1", "site-a");
  const b = await publishProject("u1", "site-b");
  await publishProject("u1", "site-quiet"); // no visits — must not appear

  const today = dayKey(new Date(), "UTC");
  const yesterday = shiftDay(today, -1);
  await seedVisits(a, [
    [today, "h1"],
    [today, "h2"],
    [yesterday, "h1"],
  ]);
  await seedVisits(b, [[today, "h9"]]);

  const series = await visitorSeriesByProject([a, b], "7d");
  expect(series.map((s) => s.slug).sort()).toEqual(["site-a", "site-b"]);

  const siteA = series.find((s) => s.slug === "site-a");
  expect(siteA?.points).toHaveLength(7); // gap-filled to the whole window
  expect(siteA?.total).toBe(3);
  expect(siteA?.points.at(-1)).toEqual({ date: today, visitors: 2 });

  const siteB = series.find((s) => s.slug === "site-b");
  expect(siteB?.total).toBe(1);
});

test("visitorSeriesByProject splits the comparison window out of the current one", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const a = await publishProject("u1", "site-a");

  const today = dayKey(new Date(), "UTC");
  await seedVisits(a, [
    [today, "h1"], // current 7-day window
    [shiftDay(today, -6), "h2"], // last day still inside it
    [shiftDay(today, -7), "h3"], // first day of the comparison window
    [shiftDay(today, -13), "h4"], // last day of the comparison window
    [shiftDay(today, -14), "h5"], // older than both windows
  ]);

  const [series] = await visitorSeriesByProject([a], "7d");
  expect(series?.points).toHaveLength(7); // the window itself is unchanged
  expect(series?.total).toBe(2);
  expect(series?.prevTotal).toBe(2);
});

test("visitorSeriesByProject reports a project that only has traffic in the comparison window", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const a = await publishProject("u1", "site-a");

  const today = dayKey(new Date(), "UTC");
  await seedVisits(a, [[shiftDay(today, -8), "h1"]]);

  // A site whose traffic stopped must still surface — the drop is the signal.
  const [series] = await visitorSeriesByProject([a], "7d");
  expect(series?.total).toBe(0);
  expect(series?.prevTotal).toBe(1);
});

test("visitorSeriesByProject covers the projects it is given and skips deleted ones", async () => {
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  const mine = await publishProject("u1", "mine");
  const theirs = await publishProject("u2", "theirs");
  const gone = await publishProject("u1", "gone");

  const today = dayKey(new Date(), "UTC");
  await seedVisits(mine, [[today, "h1"]]);
  await seedVisits(theirs, [[today, "h2"]]);
  await seedVisits(gone, [[today, "h3"]]);
  await softDeleteProject(gone);

  // Which projects the list covers is the caller's answer (sharing puts shared
  // projects in it too); a deleted one is still dropped here.
  const series = await visitorSeriesByProject([mine, gone], "7d");
  expect(series.map((s) => s.slug)).toEqual(["mine"]);
  // Nothing is returned for a project that was not asked about.
  expect(series.some((s) => s.slug === "theirs")).toBe(false);
});

// --- visitorTotals30d -----------------------------------------------------------

test("visitorTotals30d sums the 30-day window per project", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const a = await publishProject("u1", "site-a");
  const b = await publishProject("u1", "site-b");

  const today = dayKey(new Date(), "UTC");
  await seedVisits(a, [
    [today, "h1"],
    [shiftDay(today, -29), "h2"], // inside the window
    [shiftDay(today, -31), "h3"], // outside
  ]);

  const totals = await visitorTotals30d([a, b]);
  expect(totals.get(a)).toBe(2);
  expect(totals.get(b)).toBeUndefined(); // no visits → absent, reads as 0
});

test("visitorTotals30d handles an empty project list", async () => {
  expect((await visitorTotals30d([])).size).toBe(0);
});

// --- listProjects enrichment ----------------------------------------------------

test("listProjects reports id, live state and last version per project", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const liveId = await publishProject("u1", "live-site");
  await createProject("u1", { name: "draft-site", slug: "draft-site" });

  const projects = await listProjects("u1");
  const live = projects.find((p) => p.name === "live-site");
  const draft = projects.find((p) => p.name === "draft-site");
  expect(live?.id).toBe(liveId);
  expect(live?.isLive).toBe(true);
  // The dashboard card prints this next to the publish date.
  expect(live?.lastVersion).toBe(1);
  expect(draft?.isLive).toBe(false);
  expect(draft?.lastVersion).toBeNull();
});

// --- eventsPage -------------------------------------------------------------------

/** Version numbers of a feed page, in order — what these publication tests assert on. */
function versions(events: SerializedEvent[]): number[] {
  return events.flatMap((e) => (e.kind === "version" ? [e.version] : []));
}

/** The next page of the same feed, continuing from a page's cursor. */
async function nextPage(
  projectId: string,
  cursor: string | null,
): Promise<{ events: SerializedEvent[]; nextCursor: string | null }> {
  const decoded = decodeCursor(cursor);
  if (decoded === null) throw new Error("expected a usable cursor");
  return eventsPage(projectId, decoded);
}

test("events list is newest-first, published-only, and cursor-paginated", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });

  // 12 published versions + noise that must never surface as events.
  for (let i = 0; i < 12; i++) await recordVersion(proj.id, `v${i + 1}`, "", "u1", 1024);
  await recordPublication(proj.id, "rejected", "broken zip");
  await createDraft(proj.id, null, "", "u1");

  const first = await eventsPage(proj.id);
  expect(first.events).toHaveLength(EVENTS_PAGE);
  expect(versions(first.events)[0]).toBe(12); // newest first
  expect(versions(first.events).at(-1)).toBe(3);

  const second = await nextPage(proj.id, first.nextCursor);
  expect(versions(second.events)).toEqual([2, 1]);
});

test("events follow go-live time, not insertion order (late draft flip)", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });

  // Three published versions; then version 1 (oldest seq) republishes last —
  // the shape a draft flip produces.
  const v1 = await recordVersion(proj.id, null, "", "u1", 1024);
  await recordVersion(proj.id, null, "", "u1", 1024);
  await recordVersion(proj.id, null, "", "u1", 1024);
  await db
    .update(schema.publication)
    .set({ publishedAt: new Date(Date.now() + 3_600_000) })
    .where(eq(schema.publication.id, v1.id));

  const page = await eventsPage(proj.id);
  expect(versions(page.events)).toEqual([1, 3, 2]);
});

test("cursor tiebreak survives identical publish times across a page boundary", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });

  // Twelve versions pinned to one timestamp — only the id tiebreak orders them, and
  // the page boundary falls inside that one instant.
  for (let i = 0; i < 12; i++) await recordVersion(proj.id, null, "", "u1", 1024);
  await db
    .update(schema.publication)
    .set({ publishedAt: new Date("2026-07-20T10:00:00.000Z") })
    .where(eq(schema.publication.projectId, proj.id));

  const first = await eventsPage(proj.id);
  expect(first.events).toHaveLength(EVENTS_PAGE);
  const second = await nextPage(proj.id, first.nextCursor);
  // The publish sequence still orders them, and the boundary neither drops a version
  // nor repeats one, even though all twelve share a timestamp.
  expect(versions(first.events)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  expect(versions(second.events)).toEqual([2, 1]);
});

test("a page made of several event kinds keeps a cursor instead of dropping the overflow", async () => {
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });
  // Six of each: both sources come back short, yet together they overflow one page.
  // Without a cursor here the two oldest events would be unreachable for good.
  for (let i = 0; i < 6; i++) await recordVersion(proj.id, null, "", "u1", 1024);
  const declared = await declareForm(proj.id, "order", undefined, [
    { key: "name", type: "short_text", required: true },
  ]);
  expect(declared.kind).toBe("declared");
  // One lead per day, six days: leads collapse per form per day, so six
  // days is what makes six rows out of them — six on one day would be a single row.
  for (let i = 0; i < 6; i++) {
    const row = await insertLead(
      proj.id,
      "order",
      [{ key: "name", type: "short_text", value: `v${i}` }],
      "demo.pages.example",
    );
    await db
      .update(schema.lead)
      .set({ createdAt: new Date(`2026-07-${String(10 + i).padStart(2, "0")}T09:00:00.000Z`) })
      .where(eq(schema.lead.id, row.id));
  }

  const first = await eventsPage(proj.id);
  expect(first.events).toHaveLength(EVENTS_PAGE);
  expect(first.nextCursor).not.toBeNull();
  const second = await nextPage(proj.id, first.nextCursor);
  expect(second.events).toHaveLength(2);
  // Twelve events across the two pages, each exactly once.
  const keys = [...first.events, ...second.events].map((e) =>
    e.kind === "version" ? `v${e.seq}` : `l${e.at}`,
  );
  expect(new Set(keys).size).toBe(12);
});

// --- GET /api/analytics ---------------------------------------------------------

function analyticsRequest(period?: string): Request {
  const q = period ? `?period=${period}` : "";
  return new Request(`http://app/api/analytics${q}`);
}

test("dashboard analytics returns the caller's per-project series", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const projId = await publishProject("u1", "mine");
  const today = dayKey(new Date(), "UTC");
  await seedVisits(projId, [[today, "h1"]]);

  const { GET } = await import("../app/api/analytics/route");
  const res = await GET(analyticsRequest("7d"));
  expect(res.status).toBe(200);
  const body = await parseJson(res, isDashboardAnalyticsResponse);
  expect(body.period).toBe("7d");
  expect(body.series).toHaveLength(1);
  expect(body.series[0]?.slug).toBe("mine");
  expect(body.series[0]?.points).toHaveLength(7);
});

test("dashboard analytics coerces an unknown period to 3m", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");

  const { GET } = await import("../app/api/analytics/route");
  const body = await parseJson(await GET(analyticsRequest("bogus")), isDashboardAnalyticsResponse);
  expect(body.period).toBe("3m");
});

test("dashboard analytics requires a signed-in caller", async () => {
  mockSession(null);
  const { GET } = await import("../app/api/analytics/route");
  expect((await GET(analyticsRequest())).status).toBe(401);
});

// --- GET /api/projects/[slug]/events ----------------------------------------------

function eventsCtx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function eventsRequest(name: string, before?: string): Request {
  const q = before !== undefined ? `?before=${encodeURIComponent(before)}` : "";
  return new Request(`http://app/api/projects/${name}/events${q}`);
}

test("events route pages through history and stops with a null cursor", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });
  for (let i = 0; i < 12; i++) await recordVersion(proj.id, null, "", "u1", 1024);

  const { GET } = await import("../app/api/projects/[slug]/events/route");
  const first = await parseJson(await GET(eventsRequest("demo"), eventsCtx("demo")), isEventsResponse);
  expect(first.events).toHaveLength(EVENTS_PAGE);
  expect(first.nextCursor).not.toBeNull();
  // The ISO timestamp round-trips as a valid date.
  expect(Number.isNaN(Date.parse(first.events[0]?.at ?? ""))).toBe(false);

  // `not.toBeNull` above proves the cursor is set; narrow for the type-checker.
  if (first.nextCursor === null) throw new Error("unreachable");
  const second = await parseJson(
    await GET(eventsRequest("demo", first.nextCursor), eventsCtx("demo")),
    isEventsResponse,
  );
  expect(versions(second.events)).toEqual([2, 1]);
  expect(second.nextCursor).toBeNull();
});

test("events route is owner-scoped — another owner's project is 404", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await publishProject("u2", "theirs");

  const { GET } = await import("../app/api/projects/[slug]/events/route");
  expect((await GET(eventsRequest("theirs"), eventsCtx("theirs"))).status).toBe(404);
});

test("events route requires a signed-in caller", async () => {
  mockSession(null);
  const { GET } = await import("../app/api/projects/[slug]/events/route");
  expect((await GET(eventsRequest("demo"), eventsCtx("demo"))).status).toBe(401);
});

// This route used to answer a garbage cursor with page one,
// on the grounds that a tampered address should not get an error surface. It cannot
// any more. The cursor is not in an address bar — it lives in the feed's own state,
// and the feed APPENDS what comes back, so page one means the rows already on screen
// arrive again, every key collides, and the button hands back the same page for ever.
// That is what a tab left open across a deploy holds. A refusal leaks nothing the
// access check above has not already settled.
test("events route refuses a cursor it cannot read rather than restarting", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "demo", slug: "demo" });
  await recordVersion(proj.id, null, "", "u1", 1024);

  const { GET } = await import("../app/api/projects/[slug]/events/route");
  // Plain garbage, an unknown event kind, a kind this build dropped, and JS-valid
  // dates Postgres rejects: none may reach the query, and none may look like success.
  for (const bad of [
    "2026-01-01T00:00:00.000Z~lead~some-uuid",
    "garbage",
    "2026-01-01T00:00:00.000Z~1",
    // An int4-overflowing seq must never reach the query, where Postgres would raise.
    "2026-01-01T00:00:00.000Z~version~99999999999999",
    "2026-01-01T00:00:00.000Z~payment~abc",
    "2026-01-01T00:00:00.000Z~version~",
    "0000-01-01T00:00:00.000Z~version~abc",
    "+275760-09-13T00:00:00.000Z~version~abc",
  ]) {
    const res = await GET(
      new Request(`http://app/api/projects/demo/events?before=${encodeURIComponent(bad)}`),
      eventsCtx("demo"),
    );
    expect(res.status).toBe(400);
  }

  // Asking for no cursor at all is still page one — that is not a bad cursor, it is
  // the first page.
  const first = await GET(eventsRequest("demo"), eventsCtx("demo"));
  expect(first.status).toBe(200);
  const body = await parseJson(first, isEventsResponse);
  expect(body.events).toHaveLength(1);
  expect(body.nextCursor).toBeNull();
});
