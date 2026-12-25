// What the database keeps, what the HTTP routes behind the
// panel answer, and what the online MCP tools say. Runs
// against an in-memory pglite DB; only the browser session is stubbed.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { roleTooLowMessage } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProjectTool } from "@/lib/mcp/create-project-tool";
import { listProjectsTool, setProjectTagsTool } from "@/lib/mcp/tools";
import { accessMailSettled } from "@/lib/notifications/access";
import { grantAccess } from "@/lib/projects/invites";
import {
  changeProjectTags,
  createProject,
  listProjects,
  replaceProjectTags,
  type Project,
} from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  LOG_LEVEL: "error",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let cake: Project;

/** Stub the browser session; the routes resolve everything else for real. */
function signIn(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () => Promise.resolve(userId ? { user: { id: userId, email: `${userId}@example.com` } } : null),
      },
    }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  cake = await createProject("owner", { name: "Cake", slug: "cake" });
});

afterEach(async () => {
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

async function storedTags(slug = "cake"): Promise<string[] | undefined> {
  const [row] = await db.select().from(schema.project).where(eq(schema.project.slug, slug));
  return row?.tags;
}

// --- the stored set -----------------------------------------------------------------

describe("repo", () => {
  test("a project made before the feature starts with no tags", async () => {
    expect(await storedTags()).toEqual([]);
    const [summary] = await listProjects("owner");
    expect(summary?.tags).toEqual([]);
  });

  test("adds keep their order, a repeat add and a missing removal change nothing", async () => {
    await changeProjectTags(cake.id, { add: "b" }, 5);
    await changeProjectTags(cake.id, { add: "a" }, 5);
    expect(await changeProjectTags(cake.id, { add: "b" }, 5)).toEqual({ kind: "changed", tags: ["b", "a"] });
    expect(await changeProjectTags(cake.id, { remove: "zzz" }, 5)).toEqual({ kind: "changed", tags: ["b", "a"] });
    expect(await changeProjectTags(cake.id, { remove: "b" }, 5)).toEqual({ kind: "changed", tags: ["a"] });
  });

  test("an add past the limit is refused with the set as it stands", async () => {
    await replaceProjectTags(cake.id, ["a", "b", "c", "d", "e"]);
    expect(await changeProjectTags(cake.id, { add: "f" }, 5)).toEqual({
      kind: "full",
      tags: ["a", "b", "c", "d", "e"],
    });
    // Adding one it already has is still not an error at the limit.
    expect((await changeProjectTags(cake.id, { add: "a" }, 5)).kind).toBe("changed");
  });

  test("simultaneous adds never push the project past the limit", async () => {
    await replaceProjectTags(cake.id, ["a", "b", "c", "d"]);
    const outcomes = await Promise.all(
      ["x", "y", "z"].map((tag) => changeProjectTags(cake.id, { add: tag }, 5)),
    );
    expect(outcomes.filter((o) => o.kind === "changed")).toHaveLength(1);
    expect(outcomes.filter((o) => o.kind === "full")).toHaveLength(2);
    expect(await storedTags()).toHaveLength(5);
  });

  test("a deleted project reports itself gone", async () => {
    await db.delete(schema.project).where(eq(schema.project.id, cake.id));
    expect(await changeProjectTags(cake.id, { add: "a" }, 5)).toEqual({ kind: "gone" });
    expect(await replaceProjectTags(cake.id, ["a"])).toBeNull();
  });
});

// --- HTTP: the panel's single changes -------------------------------------------------

describe("routes", () => {
  async function tagsRoute() {
    return import("../app/api/projects/[slug]/tags/route");
  }
  const ctx = { params: Promise.resolve({ slug: "cake" }) };
  function req(method: string, body: unknown): Request {
    return new Request("http://app/api/projects/cake/tags", {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  test("PATCH adds a normalised tag and answers the current set", async () => {
    signIn("owner");
    const { PATCH } = await tagsRoute();
    const res = await PATCH(req("PATCH", { add: "  Client\n A " }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tags: ["client a"] });
  });

  test("PATCH refuses an empty and a too-long tag, and a full project with its tags", async () => {
    signIn("owner");
    const { PATCH } = await tagsRoute();
    const empty = await PATCH(req("PATCH", { add: "   " }), ctx);
    expect(empty.status).toBe(400);
    expect((await empty.json()).code).toBe("tag_empty");
    const long = await PATCH(req("PATCH", { add: "x".repeat(21) }), ctx);
    expect((await long.json()).code).toBe("tag_too_long");

    await replaceProjectTags(cake.id, ["a", "b", "c", "d", "e"]);
    const full = await PATCH(req("PATCH", { add: "f" }), ctx);
    expect(full.status).toBe(409);
    expect(await full.json()).toMatchObject({ code: "too_many_tags", tags: ["a", "b", "c", "d", "e"] });
  });

  test("an editing member changes tags; a commenter is refused and nothing changes", async () => {
    await grantAccess(cake, "anna@example.com", "edit");
    signIn("anna");
    const { PATCH } = await tagsRoute();
    expect((await PATCH(req("PATCH", { add: "team" }), ctx)).status).toBe(200);

    await db.delete(schema.projectAccess);
    await grantAccess(cake, "anna@example.com", "comment");
    const refused = await PATCH(req("PATCH", { remove: "team" }), ctx);
    expect(refused.status).toBe(403);
    expect(await storedTags()).toEqual(["team"]);
  });

  test("a stranger gets not-found", async () => {
    signIn("anna");
    const { PATCH } = await tagsRoute();
    expect((await PATCH(req("PATCH", { add: "x" }), ctx)).status).toBe(404);
  });

  test("POST /api/projects stores tags, or refuses a bad set and creates nothing", async () => {
    signIn("owner");
    const { POST } = await import("../app/api/projects/route");
    const post = (body: unknown) =>
      POST(
        new Request("http://app/api/projects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    const bad = await post({ name: "Pie", slug: "pie", tags: ["ok", ""] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).code).toBe("tag_empty");
    expect(await storedTags("pie")).toBeUndefined();

    const ok = await post({ name: "Pie", slug: "pie", tags: ["Draft", "client a"] });
    expect(ok.status).toBe(201);
    expect(await storedTags("pie")).toEqual(["draft", "client a"]);
  });
});

// --- the online MCP -----------------------------------------------------------------

describe("online MCP", () => {
  test("list_projects shows each project's tags and filters by all of them", async () => {
    const pie = await createProject("owner", { name: "Pie", slug: "pie" });
    await replaceProjectTags(cake.id, ["client a", "draft"]);
    await replaceProjectTags(pie.id, ["client a"]);

    const all = await listProjectsTool("owner");
    expect(all.text).toContain('tags: "client a", "draft"');
    expect(all.text).toContain('\n  tags: "client a"\n');

    const both = await listProjectsTool("owner", ["Client A", "DRAFT"]);
    expect(both.text).toContain("address: cake");
    expect(both.text).not.toContain("address: pie");

    const none = await listProjectsTool("owner", ["nobody-has-this"]);
    expect(none.isError).toBe(false);
    expect(none.text).not.toContain("address:");
  });

  test("list_projects refuses an empty or too-long filter tag", async () => {
    const empty = await listProjectsTool("owner", [" "]);
    expect(empty.isError).toBe(true);
    expect(empty.text).toContain("can't be empty");
    const long = await listProjectsTool("owner", ["x".repeat(21)]);
    expect(long.isError).toBe(true);
    expect(long.text).toContain("20 characters");
  });

  test("an empty filter list is the full list", async () => {
    await createProject("owner", { name: "Pie", slug: "pie" });
    const full = await listProjectsTool("owner", []);
    expect(full.text).toContain("address: cake");
    expect(full.text).toContain("address: pie");
  });

  test("create_project puts the tags in the order given, or creates nothing", async () => {
    const bad = await createProjectTool("owner", { name: "Pie", address: "pie", tags: ["a", "x".repeat(21)] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("Nothing was created.");
    expect(await storedTags("pie")).toBeUndefined();

    const ok = await createProjectTool("owner", { name: "Pie", address: "pie", tags: ["Zed", "alpha", "zed"] });
    expect(ok.isError).toBe(false);
    expect(await storedTags("pie")).toEqual(["zed", "alpha"]);
  });

  test("set_project_tags replaces exactly, empties, and refuses a bad set whole", async () => {
    await replaceProjectTags(cake.id, ["panel-added"]);
    const set = await setProjectTagsTool("owner", "cake", ["Design", "client a"]);
    expect(set.isError).toBe(false);
    expect(await storedTags()).toEqual(["design", "client a"]);

    const bad = await setProjectTagsTool("owner", "cake", ["a", "b", "c", "d", "e", "f"]);
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("up to 5 tags");
    expect(await storedTags()).toEqual(["design", "client a"]);

    expect((await setProjectTagsTool("owner", "cake", [])).isError).toBe(false);
    expect(await storedTags()).toEqual([]);
  });

  test("set_project_tags: an editing member may, a viewer gets the role refusal", async () => {
    await grantAccess(cake, "anna@example.com", "edit");
    expect((await setProjectTagsTool("anna", "cake", ["team"])).isError).toBe(false);

    await db.delete(schema.projectAccess);
    await grantAccess(cake, "anna@example.com", "view");
    expect(await setProjectTagsTool("anna", "cake", [])).toEqual({ text: roleTooLowMessage(), isError: true });
    expect(await storedTags()).toEqual(["team"]);
    // The viewer still reads the tags and filters by them.
    expect((await listProjectsTool("anna", ["team"])).text).toContain("address: cake");
  });

  test("set_project_tags on a project the caller cannot reach says it is not there", async () => {
    const result = await setProjectTagsTool("anna", "cake", ["x"]);
    expect(result.isError).toBe(true);
    expect(result.text).toContain('No project with the address "cake"');
  });
});
