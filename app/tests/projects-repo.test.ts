import { afterEach, beforeEach, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// The repo reads SITE_BASE_DOMAIN (to build addresses) and getDb(). Inject the
// per-test pglite instance via the setTestDb seam and provide the base domain.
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

async function repo(): Promise<typeof import("../lib/projects/repo")> {
  return import("../lib/projects/repo");
}

test("creates a project with a name and an address, and finds it by address", async () => {
  const { createProject, findActiveProjectBySlug } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const created = await createProject("u1", {
    name: "Pâtisserie Maria",
    slug: "patisserie-maria",
  });
  expect(created.name).toBe("Pâtisserie Maria");
  expect(created.slug).toBe("patisserie-maria");
  expect(created.deletedAt).toBeNull();

  const found = await findActiveProjectBySlug("patisserie-maria");
  expect(found?.id).toBe(created.id);
});

test("rejects a duplicate address (taken), naming the address constraint", async () => {
  const { createProject, NAME_CONSTRAINT } = await repo();
  const { uniqueViolationConstraint } = await import("../lib/db/errors");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");

  await createProject("u1", { name: "Mine", slug: "cake-shop" });
  // A different owner and a different name — only the address collides, and the
  // caller must be able to tell which constraint fired to word the refusal.
  const failure = await createProject("u2", { name: "Theirs", slug: "cake-shop" }).catch(
    (e: unknown) => e,
  );
  // Not the name index: the callers word every other unique violation on this
  // table as "that address is taken".
  expect(uniqueViolationConstraint(failure)).not.toBe(NAME_CONSTRAINT);
  expect(uniqueViolationConstraint(failure)).toBe("project_slug_unique");
});

test("rejects a name the owner already uses, naming the name constraint", async () => {
  const { createProject, NAME_CONSTRAINT } = await repo();
  const { uniqueViolationConstraint } = await import("../lib/db/errors");
  await seedUser(db, "u1", "u1@example.com");

  await createProject("u1", { name: "Pâtisserie Maria", slug: "patisserie-maria" });
  const failure = await createProject("u1", {
    name: "Pâtisserie Maria",
    slug: "another-address",
  }).catch((e: unknown) => e);
  expect(uniqueViolationConstraint(failure)).toBe(NAME_CONSTRAINT);
});

test("the name check ignores capitalisation — two labels must not read alike", async () => {
  const { createProject } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  await createProject("u1", { name: "Pâtisserie Maria", slug: "first" });
  await expect(
    createProject("u1", { name: "pâtisserie maria", slug: "second" }),
  ).rejects.toThrow();
});

test("the same name is free for another owner — names are per-account", async () => {
  const { createProject } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");

  await createProject("u1", { name: "Bakery", slug: "bakery-one" });
  const theirs = await createProject("u2", { name: "Bakery", slug: "bakery-two" });
  expect(theirs.name).toBe("Bakery");
});

test("a deleted address stays frozen for others — its owner may take it back", async () => {
  const { createProject, softDeleteProject, markStorageCleared, findActiveProjectBySlug } =
    await repo();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");

  const created = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  const deleted = await softDeleteProject(created.id);
  expect(deleted?.deletedAt).not.toBeNull();
  expect(await findActiveProjectBySlug("cake-shop")).toBeNull();

  // While its files are still being wiped, nobody takes the address — not even its owner...
  await expect(createProject("u1", { name: "again", slug: "cake-shop" })).rejects.toThrow();
  await markStorageCleared(created.id);
  // ...after that, strangers still cannot, but its owner gets it back as a new project.
  await expect(createProject("u2", { name: "theirs", slug: "cake-shop" })).rejects.toThrow();
  const again = await createProject("u1", { name: "again", slug: "cake-shop" });
  expect(again.id).not.toBe(created.id);
  expect((await findActiveProjectBySlug("cake-shop"))?.id).toBe(again.id);
});

test("a reclaim refused for its name leaves the deleted project its address", async () => {
  const { createProject, softDeleteProject, markStorageCleared } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const gone = await createProject("u1", { name: "Old", slug: "old-shop" });
  await softDeleteProject(gone.id);
  await markStorageCleared(gone.id);
  await createProject("u1", { name: "Taken", slug: "other" });
  await expect(createProject("u1", { name: "Taken", slug: "old-shop" })).rejects.toThrow();
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, gone.id));
  expect(row?.slug).toBe("old-shop");
});

test("a blocked project's address stays frozen even for its owner", async () => {
  const { createProject, softDeleteProject, markStorageCleared } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const created = await createProject("u1", { name: "scam", slug: "scam" });
  await db.insert(schema.projectBlock).values({ projectId: created.id, blockedByEmail: "a@instance.example" });
  await softDeleteProject(created.id);
  await markStorageCleared(created.id);
  await expect(createProject("u1", { name: "again", slug: "scam" })).rejects.toThrow();
});

test("a deleted project releases its name — only the address is frozen", async () => {
  const { createProject, softDeleteProject } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const first = await createProject("u1", { name: "Pâtisserie Maria", slug: "first" });
  await softDeleteProject(first.id);
  const again = await createProject("u1", { name: "Pâtisserie Maria", slug: "second" });
  expect(again.name).toBe("Pâtisserie Maria");
});

test("renameProject changes only the name, never the address", async () => {
  const { createProject, renameProject, findActiveProjectBySlug } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const created = await createProject("u1", {
    name: "Pâtisserie Maria",
    slug: "patisserie-maria",
  });
  const renamed = await renameProject(created.id, { name: "Pâtisserie on Main Street" });
  expect(renamed?.id).toBe(created.id);
  expect(renamed?.name).toBe("Pâtisserie on Main Street");
  expect(renamed?.slug).toBe("patisserie-maria");
  // The address still resolves — links already handed out keep working.
  expect((await findActiveProjectBySlug("patisserie-maria"))?.name).toBe(
    "Pâtisserie on Main Street",
  );
});

test("renameProject returns null for an unknown or deleted project", async () => {
  const { createProject, renameProject, softDeleteProject } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  // Who may rename is the access boundary's question (tests/project-access):
  // by the time the repo is called the row has been resolved, so all it can report is
  // that the row is gone.
  const mine = await createProject("u1", { name: "Mine", slug: "mine" });
  expect(await renameProject("does-not-exist", { name: "Nothing" })).toBeNull();

  await softDeleteProject(mine.id);
  expect(await renameProject(mine.id, { name: "Back again" })).toBeNull();
});

test("renameProject rejects a name the owner already uses elsewhere", async () => {
  const { createProject, renameProject, NAME_CONSTRAINT } = await repo();
  const { uniqueViolationConstraint } = await import("../lib/db/errors");
  await seedUser(db, "u1", "u1@example.com");

  await createProject("u1", { name: "Bakery", slug: "bakery" });
  const florist = await createProject("u1", { name: "Florist", slug: "florist" });
  const failure = await renameProject(florist.id, { name: "Bakery" }).catch((e: unknown) => e);
  expect(uniqueViolationConstraint(failure)).toBe(NAME_CONSTRAINT);
});

test("softDeleteProject returns null for a project that is already gone", async () => {
  const { createProject, softDeleteProject } = await repo();
  await seedUser(db, "u1", "u1@example.com");

  const created = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });
  expect(await softDeleteProject(created.id)).not.toBeNull();
  expect(await softDeleteProject(created.id)).toBeNull();
});

test("listProjects scopes to the owner and excludes deleted", async () => {
  const { createProject, softDeleteProject, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");

  await createProject("u1", { name: "alpha", slug: "alpha" });
  const beta = await createProject("u1", { name: "beta", slug: "beta" });
  await createProject("u2", { name: "gamma", slug: "gamma" });
  await softDeleteProject(beta.id);

  const mine = await listProjects("u1");
  expect(mine.map((p) => p.name).sort()).toEqual(["alpha"]);
  expect(mine[0].slug).toBe("alpha");
  expect(mine[0].address).toBe("alpha.pages.example");
  expect(mine[0].lastPublishedAt).toBeNull();
  expect(mine[0].lastStatus).toBeNull();
  // Their own project, so nothing about sharing.
  expect(mine[0].shared).toBe(false);
  expect(mine[0].ownerEmail).toBeNull();

  // Another owner sees only their own active project — never alpha.
  const theirs = await listProjects("u2");
  expect(theirs.map((p) => p.name)).toEqual(["gamma"]);
});

test("records publications and reports the latest outcome", async () => {
  const { createProject, recordPublication, lastPublication, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  await recordPublication(proj.id, "rejected", "Package rejected.");
  await recordPublication(proj.id, "success");

  const last = await lastPublication(proj.id);
  expect(last?.status).toBe("success");
  expect(last?.detail).toBeNull();

  const [summary] = await listProjects("u1");
  expect(summary.lastStatus).toBe("success");
  expect(summary.lastPublishedAt).not.toBeNull();
});

// The list says what the address serves and what the newest version is —
// two different things the moment a draft is open or a rollback has happened.
test("listProjects reports the served version apart from the newest one", async () => {
  const { createProject, createDraft, listProjects, setActivePublication } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const first = await recordVersion(proj.id, "v1", "", "u1", 1024);
  const second = await recordVersion(proj.id, "v2", "", "u1", 2048);
  await setActivePublication(proj.id, second.id);

  const [served] = await listProjects("u1");
  expect(served.liveVersion).toBe(second.version);
  expect(served.liveVersionAt).not.toBeNull();
  // With no draft open the newest version is the one being served.
  expect(served.latestVersion).toEqual({ number: second.version, token: second.token });

  // An open draft stands above it: the address still serves v2, the newest is v3.
  const draft = await createDraft(proj.id, second.id, "", "u1");
  const [withDraft] = await listProjects("u1");
  expect(withDraft.liveVersion).toBe(second.version);
  expect(withDraft.latestVersion).toEqual({ number: draft.version, token: draft.token });

  // A rollback moves what is served without publishing anything: the newest version
  // stays where it was, and the live one goes back.
  await setActivePublication(proj.id, first.id);
  const [rolledBack] = await listProjects("u1");
  expect(rolledBack.liveVersion).toBe(first.version);
  expect(rolledBack.lastSuccessVersion).toBe(second.version);
  expect(rolledBack.latestVersion?.number).toBe(draft.version);
});

// "Updated" is the day of the newest version, draft or publish; a rollback makes none.
test("listProjects dates a project by its newest version and names its owner", async () => {
  const { createProject, createDraft, listProjects, setActivePublication } = await repo();
  await seedUser(db, "u1", "maria.k@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const [empty] = await listProjects("u1");
  expect(empty.updatedAt).toEqual(proj.createdAt);
  expect(empty.author).toBe("maria.k");

  const first = await recordVersion(proj.id, "v1", "", "u1", 1024);
  const second = await recordVersion(proj.id, "v2", "", "u1", 1024);
  const draft = await createDraft(proj.id, second.id, "", "u1");
  const [withDraft] = await listProjects("u1");
  expect(withDraft.updatedAt).toEqual(draft.createdAt);

  await setActivePublication(proj.id, first.id);
  const [rolledBack] = await listProjects("u1");
  expect(rolledBack.updatedAt).toEqual(draft.createdAt);
});

// A draft is not a publish outcome, and it rides in the same query as the
// publications — so the guard is that it stays out of what the panel calls the last
// attempt.
test("an open draft does not become the project's last outcome", async () => {
  const { createProject, createDraft, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const published = await recordVersion(proj.id, "v1", "", "u1", 1024);
  await createDraft(proj.id, published.id, "", "u1");

  const [summary] = await listProjects("u1");
  expect(summary.lastStatus).toBe("success");
  expect(summary.lastVersion).toBe(published.version);
  expect(summary.lastSuccessVersion).toBe(published.version);
});

// --- draft versions -------------------------------------------------

test("createDraft allocates a number and draft status, recording the parent", async () => {
  const { createProject, createDraft } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const parent = await recordVersion(proj.id, "v1", "", "u1", 1024);
  const draft = await createDraft(proj.id, parent.id, "", "u1");
  expect(draft.status).toBe("draft");
  expect(draft.version).toBe(parent.version + 1);
  expect(draft.parentId).toBe(parent.id);
  expect(draft.token).not.toBeNull();
});

test("only one draft per project is allowed", async () => {
  const { createProject, createDraft } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  await createDraft(proj.id, null, "", "u1");
  await expect(createDraft(proj.id, null, "", "u1")).rejects.toThrow();
});

test("findDraft and findVersionByNumber address versions correctly", async () => {
  const { createProject, createDraft, findDraft, findVersionByNumber } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const published = await recordVersion(proj.id, null, "", "u1", 1024);
  const draft = await createDraft(proj.id, null, "", "u1");

  expect((await findDraft(proj.id))?.id).toBe(draft.id);
  expect((await findVersionByNumber(proj.id, published.version))?.id).toBe(published.id);
  expect((await findVersionByNumber(proj.id, draft.version))?.id).toBe(draft.id);
  expect(await findVersionByNumber(proj.id, 999)).toBeNull();
});

test("listVersions excludes drafts, markVersionPublished promotes one", async () => {
  const { createProject, createDraft, listVersions, markVersionPublished, findVersionByNumber } =
    await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const draft = await createDraft(proj.id, null, "", "u1");
  expect(await listVersions(proj.id, null)).toHaveLength(0);
  // A draft has no publish time yet — its date must not read as "published".
  expect(draft.publishedAt).toBeNull();

  await markVersionPublished(draft.id, "shipped", 2048);
  const listed = await listVersions(proj.id, null);
  expect(listed).toHaveLength(1);
  expect(listed[0].version).toBe(draft.version);
  expect((await findVersionByNumber(proj.id, draft.version))?.status).toBe("success");
  expect(listed[0].description).toBe("shipped");
  // Publishing stamps the go-live time while leaving the creation time intact.
  expect(listed[0].publishedAt).not.toBeNull();
  expect(listed[0].createdAt.getTime()).toBe(draft.createdAt.getTime());
});

test("deleting a parent version clears its children's parent reference", async () => {
  const { createProject, createDraft, deletePublication, findVersionByNumber } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const parent = await recordVersion(proj.id, null, "", "u1", 1024);
  const child = await createDraft(proj.id, parent.id, "", "u1");
  await deletePublication(parent.id);

  const reloaded = await findVersionByNumber(proj.id, child.version);
  expect(reloaded?.parentId).toBeNull();
});

test("a refused attempt is the last outcome, and the publish before it still stands", async () => {
  const { createProject, recordPublication, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const published = await recordVersion(proj.id, null, "", "u1", 1024);
  await recordPublication(proj.id, "rejected", "Package rejected.");

  const [summary] = await listProjects("u1");
  // The agent is told what just happened: the newest attempt was refused.
  expect(summary.lastStatus).toBe("rejected");
  expect(summary.lastVersion).toBeNull();
  // The panel is told what the site actually published, which the refusal did not
  // undo — the two are read from the same rows, so they cannot drift.
  expect(summary.lastSuccessVersion).toBe(published.version);
  expect(summary.lastSuccessAt).not.toBeNull();
});

test("a project that never published has no publish to report", async () => {
  const { createProject, recordPublication, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  await recordPublication(proj.id, "rejected", "Package rejected.");

  const [summary] = await listProjects("u1");
  expect(summary.lastStatus).toBe("rejected");
  expect(summary.lastSuccessAt).toBeNull();
  expect(summary.lastSuccessVersion).toBeNull();
});

test("listProjects ignores a draft when reporting the last outcome", async () => {
  const { createProject, createDraft, listProjects } = await repo();
  await seedUser(db, "u1", "u1@example.com");
  const proj = await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  await recordVersion(proj.id, null, "", "u1", 1024); // a published version
  await createDraft(proj.id, null, "", "u1"); // a later draft — must not be the "last outcome"

  const [summary] = await listProjects("u1");
  expect(summary.lastStatus).toBe("success");
  expect(summary.lastPublishedAt).not.toBeNull();
});
