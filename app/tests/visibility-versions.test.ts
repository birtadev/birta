// Version addresses and the special addresses: a
// version opens for members only, whatever the project's general access; it counts
// visits and takes leads like the project's address; a deleted one says so to those
// with access; and the old remarks link answers nothing.
//
// The handshake that gets a member's cookie onto a version host is in
// review-access.test.ts; here the cookie is minted directly.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { declareForm } from "@/lib/leads/forms";
import { listLeads } from "@/lib/leads/lead-repo";
import {
  createProject,
  deletePublication,
  recordDeletedVersion,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { buildVersionAddress } from "@/lib/projects/version-address";
import { issueGuestCookie, issueSessionCookie, projectScope, versionScope } from "@/lib/review/access";
import { siteAccessPath } from "@/lib/review/gate";
import { versionPrefix } from "@/lib/s3";

import { makeEnvHelpers } from "./helpers/env";
import { FIELDS, VALID_ENV as LEAD_ENV } from "./helpers/lead-intake";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const SLUG = "cake";
const BROWSER = "Mozilla/5.0 (Macintosh) Safari/605.1.15";

const ENV: Record<string, string> = {
  // The lead instance's ceilings, so a lead posted here is judged as on the project address.
  ...LEAD_ENV,
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta OÜ",
  COMPANY_CONTACT_EMAIL: "hi@birta.test",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
  REVIEW_COMMENT_MAX_LENGTH: "2000",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "200",
  REVIEW_SESSION_TTL_SECONDS: "43200",
  REVIEW_GRANT_TTL_SECONDS: "60",
  REVIEW_HANDOFF_TTL_SECONDS: "15",
  REVIEW_HANDSHAKE_RETRY_SECONDS: "60",
  REVIEW_GUEST_TTL_SECONDS: "31536000",
  REVIEW_GUEST_WINDOW_SECONDS: "60",
  REVIEW_GUEST_MAX: "10",
  REVIEW_MAX_GUESTS_PER_PROJECT: "1000",
  PROJECT_PASSWORD_MAX_FAILURES: "10",
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;
let project: Project;
let version: VersionRow;
let host: string;

/** Stand in for the panel session the gate reads; null is a signed-out browser. */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(
            userId === null
              ? null
              : { user: { id: userId, email: `${userId}@example.com` }, session: { id: `${userId}-session` } },
          ),
      },
    }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  for (const id of ["owner", "member", "stranger"]) {
    await seedUser(db, id, `${id}@example.com`);
    await seedSession(db, `${id}-session`, id);
  }
  // As open as a project gets — by link, commenting, indexed — so that whatever a
  // version refuses below is refused by the version rule alone.
  project = await createProject("owner", {
    name: "Cake",
    slug: SLUG,
    generalAccess: "link",
    linkRole: "comment",
    indexing: true,
  });
  version = await recordVersion(project.id, null, "", "owner", 1024);
  await setActivePublication(project.id, version.id);
  await db.insert(schema.projectAccess).values({
    id: "access-member",
    projectId: project.id,
    userId: "member",
    role: "view",
  });
  host = buildVersionAddress(version.token, "pages.example");
  const bucket = new Map<string, Uint8Array>();
  bucket.set(`${versionPrefix(SLUG, version.token)}index.html`, new TextEncoder().encode("<html><body><h1>v1</h1></body></html>"));
  store.buckets.set("sites", bucket);
  mockSession(null);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** The `name=value` part of a Set-Cookie header, as the browser sends it back. */
function sent(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

/** The version-host cookie a signed-in account carries after the handshake. */
function versionCookie(userId: string): string {
  return sent(issueSessionCookie(versionScope(version.token), userId, `${userId}-session`));
}

/** One request on the version's own address, as the edge rewrites it. */
async function onVersion(
  path: string,
  opts: { cookie?: string; nav?: boolean; method?: "GET" | "POST"; body?: unknown } = {},
): Promise<Response> {
  const label = host.split(".")[0] ?? "";
  const headers: Record<string, string> = {
    host,
    "user-agent": BROWSER,
    "sec-fetch-mode": opts.nav === false || opts.method === "POST" ? "cors" : "navigate",
  };
  if (opts.cookie !== undefined) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const route = await import("../app/api/preview/[address]/[...path]/route");
  const req = new Request(`https://${host}/${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const ctx = { params: Promise.resolve({ address: label, path: path.split("/") }) };
  return opts.method === "POST" ? route.POST(req, ctx) : route.GET(req, ctx);
}

/** The panel gate, asked about the version's host. */
async function gate(): Promise<Response> {
  const { GET } = await import("../app/api/site-access/[host]/route");
  return GET(new Request(`https://instance.example${siteAccessPath(host, "/")}`), {
    params: Promise.resolve({ host: encodeURIComponent(host) }),
  });
}

describe("a version's own address", () => {
  test("opens for a member, never in an index or a shared cache", async () => {
    const page = await onVersion("index.html", { cookie: versionCookie("member") });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>v1</h1>");
    // Indexing is on and the project is open by link — a version is still never
    // indexed and its answer depends on who asks.
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(page.headers.get("cache-control")).toBe("private, no-store");
  });

  test("the role by link does not reach it: a signed-in stranger and a guest are turned away", async () => {
    // A signed-in stranger's own cookie is not membership: the page goes to the panel,
    // which sends them on to ask for access.
    const stranger = await onVersion("index.html", { cookie: versionCookie("stranger") });
    expect(stranger.status).toBe(302);
    mockSession("stranger");
    expect((await gate()).headers.get("location")).toBe(`/access/${encodeURIComponent(host)}`);

    // A guest of the project's address carries nothing the version honours.
    const guest = sent(issueGuestCookie(projectScope(project.id)).cookie);
    const asset = await onVersion("index.html", { cookie: guest, nav: false });
    expect(asset.status).toBe(404);
    expect(await asset.text()).not.toContain("v1");
  });

  test("a member's page is a visit to the project", async () => {
    await onVersion("index.html", { cookie: versionCookie("member") });
    // The count is fire-and-forget; give it a turn to land.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const visits = await db.select().from(schema.visitDaily);
    expect(visits.map((row) => row.projectId)).toEqual([project.id]);
  });

  test("a lead posted by a member lands in the project's leads", async () => {
    const declared = await declareForm(project.id, "order_cake", "Order", FIELDS);
    expect(declared.kind).toBe("declared");
    const res = await onVersion("_forms/order_cake", {
      method: "POST",
      cookie: versionCookie("member"),
      body: { name: "Anna" },
    });
    expect(res.status).toBe(201);
    const leads = await listLeads(project.id, { limit: 10 });
    expect(leads).toHaveLength(1);
  });
});

describe("a deleted version", () => {
  beforeEach(async () => {
    await recordDeletedVersion(project.id, version.token);
    await deletePublication(version.id);
  });

  test("a page navigation goes through the panel, anything else answers nothing", async () => {
    const page = await onVersion("index.html");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(`https://instance.example${siteAccessPath(host, "/")}`);
    expect((await onVersion("index.html", { nav: false })).status).toBe(404);
  });

  test("someone with access sees that it was deleted and the way to the project", async () => {
    mockSession("member");
    const screen = await gate();
    expect(screen.status).toBe(410);
    const body = await screen.text();
    expect(body).toContain("This version was deleted");
    expect(body).toContain("Open the project");
    expect(body).toContain(`https://${SLUG}.pages.example`);
    expect(screen.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  test("without access, sign-in and the access request come first", async () => {
    const signedOut = await gate();
    expect(signedOut.headers.get("location")?.startsWith("/login?returnTo=")).toBe(true);
    mockSession("stranger");
    expect((await gate()).headers.get("location")).toBe(`/access/${encodeURIComponent(host)}`);
  });
});

test("the project's old remarks link answers nothing here", async () => {
  const { GET } = await import("../app/remarks/[project]/[[...path]]/route");
  const res = GET();
  expect(res.status).toBe(404);
  expect(await res.text()).toContain("Nothing here");
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
});
