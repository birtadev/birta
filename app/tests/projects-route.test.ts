import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { noSuchProjectMessage } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProject } from "@/lib/projects/repo";
import * as s3 from "@/lib/s3";

// Snapshot at eval time — see versions.test.ts: restoring from the live
// namespace would re-register the active mock instead of the real module.
const realS3 = { ...s3 };

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// Routes run against an in-memory pglite DB (real repo + real unique constraint);
// only the session and S3 are mocked. SITE_BASE_DOMAIN feeds the address builder.
const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const ENV_KEYS = Object.keys(VALID_ENV);

let savedEnv: Map<string, string | undefined>;
let db: TestDb;

/** Stub the panel session; null is a caller nobody signed in as. */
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
  mock.module("@/lib/s3", () => realS3);
});

function postRequest(body: unknown): Request {
  return new Request("http://app/api/projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// --- POST /api/projects ------------------------------------------------------

test("POST rejects a caller with no session", async () => {
  mockSession(null);
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "cake-shop" }));
  expect(res.status).toBe(401);
});

test("POST derives the address from a free-form name (no address passed)", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Pâtisserie Maria" }));
  expect(res.status).toBe(201);
  // The answer carries both, so the caller can say where the site will open.
  expect(await res.json()).toEqual({
    name: "Pâtisserie Maria",
    slug: "patisserie-maria",
    address: "patisserie-maria.pages.example",
    access: "invited",
    linkRole: "view",
    indexing: false,
    invited: [],
  });
});

test("POST takes an explicitly given address without deriving one", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Pâtisserie Maria", slug: "maria" }));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({
    name: "Pâtisserie Maria",
    slug: "maria",
    address: "maria.pages.example",
    access: "invited",
    linkRole: "view",
    indexing: false,
    invited: [],
  });
});

test("POST treats a blank explicit address as none and derives one", async () => {
  // The panel always sends the field; an empty string is not a choice.
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Pâtisserie Maria", slug: "   " }));
  expect(res.status).toBe(201);
  expect(((await res.json()) as { slug: string }).slug).toBe("patisserie-maria");
});

test("POST rejects a name no address can be built from", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "🎂🎂" }));
  expect(res.status).toBe(400);
  expect(((await res.json()) as { code: string }).code).toBe("no_address");
  // Nothing was created: no address was invented.
  const rows = await db.select().from(schema.project);
  expect(rows).toHaveLength(0);
});

test("POST rejects an empty or over-long name with a name-specific code", async () => {
  mockSession("u1");
  const { POST } = await import("../app/api/projects/route");
  expect(((await (await POST(postRequest({ name: "   " }))).json()) as { code: string }).code).toBe(
    "name_invalid",
  );
  const long = await POST(postRequest({ name: "a".repeat(61) }));
  expect(long.status).toBe(400);
  expect(((await long.json()) as { code: string }).code).toBe("name_invalid");
});

test("POST rejects an invalid explicit address with a reason code", async () => {
  mockSession("u1");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Cake Shop", slug: "Cake Shop" }));
  expect(res.status).toBe(400);
  expect(((await res.json()) as { code: string }).code).toBe("invalid");
});

test("POST rejects a reserved address", async () => {
  mockSession("u1");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "The panel", slug: "app" }));
  expect(res.status).toBe(400);
  expect(((await res.json()) as { code: string }).code).toBe("reserved");
});

test("POST creates a project and returns its address", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "cake-shop" }));
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({
    name: "cake-shop",
    slug: "cake-shop",
    address: "cake-shop.pages.example",
    access: "invited",
    linkRole: "view",
    indexing: false,
    invited: [],
  });
});

test("POST maps a taken or frozen address to 409", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "Mine", slug: "cake-shop" });
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Another one", slug: "cake-shop" }));
  expect(res.status).toBe(409);
  expect(((await res.json()) as { code: string }).code).toBe("taken");
});

test("POST maps a name the owner already uses to 409 name_taken", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "Pâtisserie Maria", slug: "first" });
  const { POST } = await import("../app/api/projects/route");
  const res = await POST(postRequest({ name: "Pâtisserie Maria", slug: "second" }));
  expect(res.status).toBe(409);
  // The refusal must be about the name, not the address.
  expect(((await res.json()) as { code: string }).code).toBe("name_taken");
});

// --- PATCH /api/projects/[slug] ----------------------------------------------

function projectCtx(slug: string): { params: Promise<{ slug: string }> } {
  return { params: Promise.resolve({ slug }) };
}

function patchRequest(slug: string, body: unknown): Request {
  return new Request(`http://app/api/projects/${slug}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("PATCH renames a project, leaving its address untouched", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "Pâtisserie Maria", slug: "patisserie-maria" });
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  const res = await PATCH(
    patchRequest("patisserie-maria", { name: "  Pâtisserie on Main Street  " }),
    projectCtx("patisserie-maria"),
  );
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    name: "Pâtisserie on Main Street",
    slug: "patisserie-maria",
    address: "patisserie-maria.pages.example",
    icon: "🌐",
  });
});

test("POST takes an icon, takes none as the default, and refuses what is not one emoji", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { POST } = await import("../app/api/projects/route");

  const { listProjects } = await import("../lib/projects/repo");
  const iconOf = async (name: string): Promise<string | undefined> =>
    (await listProjects("u1")).find((p) => p.name === name)?.icon;

  const given = await POST(postRequest({ name: "Bakery", icon: "🍰" }));
  expect(given.status).toBe(201);
  expect(await iconOf("Bakery")).toBe("🍰");

  // A blank field is no icon: the default is taken, not an error.
  const blank = await POST(postRequest({ name: "Cafe", icon: "  " }));
  expect(blank.status).toBe(201);
  expect(await iconOf("Cafe")).toBe("🌐");

  const bad = await POST(postRequest({ name: "Shop", icon: "ab" }));
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ code: "icon_invalid" });
});

test("PATCH changes the icon alone, and refuses what is not one emoji", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  const { createProject } = await import("../lib/projects/repo");
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  await createProject("u1", { name: "Bakery", slug: "bakery" });

  const changed = await PATCH(patchRequest("bakery", { icon: "🥐" }), projectCtx("bakery"));
  expect(changed.status).toBe(200);
  expect(await changed.json()).toMatchObject({ name: "Bakery", icon: "🥐" });

  const bad = await PATCH(patchRequest("bakery", { icon: "🥐🥐" }), projectCtx("bakery"));
  expect(bad.status).toBe(400);
  expect(await bad.json()).toMatchObject({ code: "icon_invalid" });
});

test("PATCH answers 404 for an unknown and a foreign project alike", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u2", { name: "Theirs", slug: "theirs" });
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  const foreign = await PATCH(patchRequest("theirs", { name: "Mine now" }), projectCtx("theirs"));
  const unknown = await PATCH(patchRequest("ghost", { name: "Mine now" }), projectCtx("ghost"));
  expect(foreign.status).toBe(404);
  expect(unknown.status).toBe(404);
  // The shared non-probing refusal every surface gives: one sentence, differing only
  // in the address the caller passed back to them, so the two cannot be told apart.
  expect(await foreign.json()).toEqual({
    error: noSuchProjectMessage("theirs"),
    code: "no_such_project",
  });
  expect(await unknown.json()).toEqual({
    error: noSuchProjectMessage("ghost"),
    code: "no_such_project",
  });
});

test("PATCH rejects an invalid name and a name the owner already uses", async () => {
  mockSession("u1");
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "Bakery", slug: "bakery" });
  await createProject("u1", { name: "Florist", slug: "florist" });
  const { PATCH } = await import("../app/api/projects/[slug]/route");

  const empty = await PATCH(patchRequest("florist", { name: "  " }), projectCtx("florist"));
  expect(empty.status).toBe(400);
  expect(((await empty.json()) as { code: string }).code).toBe("name_invalid");

  const taken = await PATCH(patchRequest("florist", { name: "bakery" }), projectCtx("florist"));
  expect(taken.status).toBe(409);
  expect(((await taken.json()) as { code: string }).code).toBe("name_taken");
});

test("PATCH requires a caller", async () => {
  mockSession(null);
  const { PATCH } = await import("../app/api/projects/[slug]/route");
  const res = await PATCH(patchRequest("x", { name: "Any" }), projectCtx("x"));
  expect(res.status).toBe(401);
});

// --- DELETE /api/projects/[slug] --------------------------------------------

/** Mock S3 so deletion records the cleared prefix without touching real storage. */
function mockS3(): { deleted: string[] } {
  const deleted: string[] = [];
  mock.module("@/lib/s3", () => ({
    ...s3,
    getS3Client: () => ({}),
    deleteByPrefix: (_client: unknown, prefix: string) => {
      deleted.push(prefix);
      return Promise.resolve();
    },
  }));
  return { deleted };
}

test("DELETE requires a session", async () => {
  mockSession(null);
  const { DELETE } = await import("../app/api/projects/[slug]/route");
  const res = await DELETE(new Request("http://app/api/projects/x", { method: "DELETE" }), projectCtx("x"));
  expect(res.status).toBe(401);
});

test("DELETE returns 404 when the project is not the owner's", async () => {
  mockSession("u1");
  await seedUser(db, "u2", "u2@example.com");
  await createProject("u2", { name: "theirs", slug: "theirs" });
  const { DELETE } = await import("../app/api/projects/[slug]/route");
  const res = await DELETE(
    new Request("http://app/api/projects/theirs", { method: "DELETE" }),
    projectCtx("theirs"),
  );
  expect(res.status).toBe(404);
});

test("DELETE soft-deletes, freezes the address, clears the served files and notes it", async () => {
  mockSession("u1");
  const { deleted } = mockS3();
  await seedUser(db, "u1", "u1@example.com");
  await createProject("u1", { name: "cake-shop", slug: "cake-shop" });

  const { DELETE } = await import("../app/api/projects/[slug]/route");
  const res = await DELETE(
    new Request("http://app/api/projects/cake-shop", { method: "DELETE" }),
    projectCtx("cake-shop"),
  );
  expect(res.status).toBe(200);
  // Both the served bucket and the sources archive are cleared under the prefix.
  expect(deleted).toEqual(["cake-shop/", "cake-shop/"]);

  // The row is soft-deleted: deletedAt set, so the address stays frozen; the files are
  // gone, so its owner may take it back.
  const [row] = await db
    .select()
    .from(schema.project)
    .where(eq(schema.project.slug, "cake-shop"));
  expect(row.deletedAt).not.toBeNull();
  expect(row.storageClearedAt).not.toBeNull();
});
