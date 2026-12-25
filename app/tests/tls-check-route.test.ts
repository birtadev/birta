import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import { createProject, findActiveProjectBySlug } from "@/lib/projects/repo";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

let db: TestDb;
let savedDomain: string | undefined;
let savedPanel: string | undefined;

beforeEach(async () => {
  db = await makeTestDb();
  savedDomain = process.env.SITE_BASE_DOMAIN;
  process.env.SITE_BASE_DOMAIN = "pages.example";
  savedPanel = process.env.BETTER_AUTH_URL;
  process.env.BETTER_AUTH_URL = "https://instance.example";
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
  else process.env.SITE_BASE_DOMAIN = savedDomain;
  if (savedPanel === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedPanel;
});

function askReq(domain: string | null): Request {
  const url = domain === null ? "http://app/api/tls-check" : `http://app/api/tls-check?domain=${domain}`;
  return new Request(url);
}

/** Connect a domain to a fresh project and activate it. */
async function activeDomain(): Promise<void> {
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  const proj = await findActiveProjectBySlug("cake-shop");
  if (proj) await markDomainActive(proj.id);
}

test("allows (200) an active custom domain", async () => {
  await activeDomain();
  const { GET } = await import("../app/api/tls-check/route");
  expect((await GET(askReq("example.com"))).status).toBe(200);
});

test("denies (403) a pending domain — no cert before verification", async () => {
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com"); // pending, not active
  const { GET } = await import("../app/api/tls-check/route");
  expect((await GET(askReq("example.com"))).status).toBe(403);
});

test("denies (403) an unknown domain", async () => {
  const { GET } = await import("../app/api/tls-check/route");
  expect((await GET(askReq("nobody.example"))).status).toBe(403);
});

test("rejects (400) a request without a domain", async () => {
  const { GET } = await import("../app/api/tls-check/route");
  expect((await GET(askReq(null))).status).toBe(400);
});

// A self-hosted instance's server asks about every host it serves.
test("allows the panel, the sites domain, its www and a live project under it", async () => {
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const { GET } = await import("../app/api/tls-check/route");
  for (const host of ["instance.example", "pages.example", "www.pages.example", "cake-shop.pages.example"]) {
    expect((await GET(askReq(host))).status).toBe(200);
  }
});

test("denies a label under the sites domain that names nothing", async () => {
  const { GET } = await import("../app/api/tls-check/route");
  expect((await GET(askReq("nobody.pages.example"))).status).toBe(403);
  expect((await GET(askReq("0f8fad5b-d9cb-469f-a165-70867728950e.pages.example"))).status).toBe(403);
});
