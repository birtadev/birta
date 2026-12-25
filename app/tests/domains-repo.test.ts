import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// The repo reads SITE_BASE_DOMAIN (to reject platform domains) and getDb().
let db: TestDb;
let savedDomain: string | undefined;

beforeEach(async () => {
  db = await makeTestDb();
  savedDomain = process.env.SITE_BASE_DOMAIN;
  process.env.SITE_BASE_DOMAIN = "pages.example";
  setTestDb(db);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
  else process.env.SITE_BASE_DOMAIN = savedDomain;
});

async function domains(): Promise<typeof import("../lib/domains/repo")> {
  return import("../lib/domains/repo");
}

async function projects(): Promise<typeof import("../lib/projects/repo")> {
  return import("../lib/projects/repo");
}

test("connects a domain in the pending state, normalized", async () => {
  const { connectDomain, getDomainForProject } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const result = await connectDomain("u1", "cake-shop", "  Example.COM ");
  expect(result.ok).toBe(true);
  const stored = await getDomainForProject(proj.id);
  expect(stored?.domain).toBe("example.com");
  expect(stored?.status).toBe("pending");
  expect(stored?.verifiedAt).toBeNull();
});

test("rejects connecting to an unknown or foreign project as not-owner", async () => {
  const { connectDomain } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u2", { name: "theirs", slug: "theirs" });

  expect(await connectDomain("u1", "missing", "example.com")).toEqual({
    ok: false,
    reason: "not-owner",
  });
  expect(await connectDomain("u1", "theirs", "example.com")).toEqual({
    ok: false,
    reason: "not-owner",
  });
});

test("rejects an invalid domain and a platform domain", async () => {
  const { connectDomain } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  expect(await connectDomain("u1", "cake-shop", "not a domain")).toEqual({
    ok: false,
    reason: "invalid",
  });
  // Our own base domain and its subdomains are not connectable.
  expect(await connectDomain("u1", "cake-shop", "foo.pages.example")).toEqual({
    ok: false,
    reason: "invalid",
  });
});

test("one domain per project", async () => {
  const { connectDomain } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  expect((await connectDomain("u1", "cake-shop", "example.com")).ok).toBe(true);
  expect(await connectDomain("u1", "cake-shop", "another.com")).toEqual({
    ok: false,
    reason: "project-has-domain",
  });
});

test("a pending domain reserves nothing — several projects can await the same one", async () => {
  const { connectDomain } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u1", { name: "mine", slug: "mine" });
  await createProject("u2", { name: "theirs", slug: "theirs" });

  expect((await connectDomain("u1", "mine", "example.com")).ok).toBe(true);
  // Another owner can add the same domain while it is only pending — no squatting.
  expect((await connectDomain("u2", "theirs", "example.com")).ok).toBe(true);
});

test("an active domain is exclusive — first to verify wins, the rest are refused", async () => {
  const { connectDomain, markDomainActive, findActiveDomainProject } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await seedUser(db, "u3", "u3@example.com");
  const mine = await createProject("u1", { name: "mine", slug: "mine" });
  const theirs = await createProject("u2", { name: "theirs", slug: "theirs" });
  await createProject("u3", { name: "third", slug: "third" });

  // Both hold the same domain pending; u1 verifies first and wins it.
  await connectDomain("u1", "mine", "example.com");
  await connectDomain("u2", "theirs", "example.com");
  expect(await markDomainActive(mine.id)).toBe("active");
  // u2's later verification loses the race — the DB rejects a second active row.
  expect(await markDomainActive(theirs.id)).toBe("taken");
  expect((await findActiveDomainProject("example.com"))?.project.id).toBe(mine.id);

  // A fresh connect of an already-active domain is refused up front.
  expect(await connectDomain("u3", "third", "example.com")).toEqual({
    ok: false,
    reason: "taken",
  });
});

test("disconnect frees an active domain for reuse", async () => {
  const { connectDomain, markDomainActive, disconnectDomain, getDomainForProject } =
    await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  const mine = await createProject("u1", { name: "mine", slug: "mine" });
  await createProject("u2", { name: "theirs", slug: "theirs" });

  await connectDomain("u1", "mine", "example.com");
  await markDomainActive(mine.id);
  // The removed row comes back so the caller can still tell an active domain from a
  // pending one after it is gone.
  expect(await disconnectDomain("u1", "mine")).toMatchObject({ status: "active" });
  expect(await getDomainForProject(mine.id)).toBeNull();

  // The freed domain can be connected and activated again by another owner.
  expect((await connectDomain("u2", "theirs", "example.com")).ok).toBe(true);
});

test("disconnect returns null for a project that is not the owner's or has no domain", async () => {
  const { connectDomain, disconnectDomain } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u1", { name: "mine", slug: "mine" });
  await createProject("u2", { name: "theirs", slug: "theirs" });
  await connectDomain("u1", "mine", "example.com");

  expect(await disconnectDomain("u2", "mine")).toBeNull(); // not the owner
  expect(await disconnectDomain("u1", "mine")).toMatchObject({ domain: "example.com" });
  expect(await disconnectDomain("u1", "mine")).toBeNull(); // nothing left
});

test("markDomainActive activates and findActiveDomainProject resolves it", async () => {
  const { connectDomain, markDomainActive, findActiveDomainProject } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");

  // Pending is not resolvable — the site must not open before verification.
  expect(await findActiveDomainProject("example.com")).toBeNull();

  await markDomainActive(proj.id);
  const hit = await findActiveDomainProject("EXAMPLE.com");
  expect(hit?.project.id).toBe(proj.id);
});

test("findActiveDomainProject excludes soft-deleted projects", async () => {
  const { connectDomain, markDomainActive, findActiveDomainProject } = await domains();
  const { createProject, softDeleteProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");
  await markDomainActive(proj.id);

  // Soft-delete leaves the domain row; the join must still exclude it.
  const { findActiveProjectBySlug } = await projects();
  const doomed = await findActiveProjectBySlug("cake-shop");
  // Non-null: the test created it a few lines above.
  await softDeleteProject(doomed!.id);
  expect(await findActiveDomainProject("example.com")).toBeNull();
});

test("deleteDomainForProject removes the row (project deletion path)", async () => {
  const { connectDomain, deleteDomainForProject, getDomainForProject } = await domains();
  const { createProject } = await projects();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  await connectDomain("u1", "cake-shop", "example.com");

  await deleteDomainForProject(proj.id);
  expect(await getDomainForProject(proj.id)).toBeNull();
});
