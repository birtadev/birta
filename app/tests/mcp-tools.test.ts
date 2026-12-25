import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { dayKey, shiftDay } from "@/lib/analytics/visitor";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProject, findDraft } from "@/lib/projects/repo";
import { writeFileTool } from "../lib/mcp/file-tools";
import { createProjectTool, suffixedSlug } from "../lib/mcp/create-project-tool";
import {
  listProjectsTool,
  renameProjectTool,
  rollbackTool,
  statsTool,
} from "../lib/mcp/tools";
import type { ToolText } from "../lib/mcp/shared";
import { createVersionTool, listVersionsTool, publishVersionTool } from "../lib/mcp/version-tools";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const dec = new TextDecoder();

const OWNER_ID = "u1";
const OTHER_ID = "u2";

// Everything the shared publish/rollback pipelines and tools read from env.
const VALID_ENV: Record<string, string> = {
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  SITE_BASE_DOMAIN: "birta.orb.local",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
  APP_ENV: "development",
  BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: "http://localhost:3000",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "1",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  // The upload route asks for a panel session first, and building the auth
  // instance validates the mail config too (fail-fast).
  SMTP_URL: "",
  EMAIL_FROM: "Birta <no-reply@example.com>",
  EMAIL_SEND_MAX_ATTEMPTS: "3",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  GOOGLE_SIGNIN_ENABLED: "false",
  GITHUB_SIGNIN_ENABLED: "false",
  OAUTH_SIGNIN_ENABLED: "false",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

// A minimal valid site package.
const SITE_FILES = [
  { path: "index.html", content: "<h1>hello</h1>" },
  { path: "assets/app.css", content: "body{}" },
];

describe("online MCP tools", () => {
  let savedEnv: Map<string, string | undefined>;
  let db: TestDb;
  let store: MemStore;

  beforeEach(async () => {
    savedEnv = applyEnv(VALID_ENV);
    db = await makeTestDb();
    setTestDb(db);
    await seedUser(db, OWNER_ID, "u1@example.com");
    await seedUser(db, OTHER_ID, "u2@example.com");
    await createProject(OWNER_ID, { name: "demo", slug: "demo" });
    await createProject(OTHER_ID, { name: "their-shop", slug: "their-shop" });
    store = newStore();
    memS3(store);
  });

  afterEach(async () => {
    setTestDb(undefined);
    await closeTestDb(db);
    restoreEnv(savedEnv);
    restoreS3();
  });

  /** Publication rows of a project by name, oldest first. */
  async function publicationsOf(name: string): Promise<Array<typeof schema.publication.$inferSelect>> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, name));
    return db
      .select()
      .from(schema.publication)
      .where(eq(schema.publication.projectId, proj.id))
      .orderBy(schema.publication.seq);
  }

  async function activeIdOf(name: string): Promise<string | null> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, name));
    return proj?.activePublicationId ?? null;
  }

  async function projectIdOf(name: string): Promise<string> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, name));
    return proj.id;
  }

  function bucketKeys(bucket: string): string[] {
    return [...(store.buckets.get(bucket)?.keys() ?? [])].sort();
  }

  // Publish a site the way a client does now: a draft, its files, then publish
  // by number. Used as setup for the tools that need a published version.
  async function publishSite(
    project: string,
    files: Array<{ path: string; content: string }>,
    note?: string,
  ): Promise<ToolText> {
    const created = await createVersionTool(OWNER_ID, project);
    if (created.isError) throw new Error(`setup create_version failed: ${created.text}`);
    const draft = await findDraft(await projectIdOf(project));
    if (!draft) throw new Error("setup: no draft after create_version");
    for (const f of files) {
      const w = await writeFileTool(OWNER_ID, project, draft.version, f.path, f.content);
      if (w.isError) throw new Error(`setup write_file ${f.path} failed: ${w.text}`);
    }
    return publishVersionTool(OWNER_ID, project, draft.version, note);
  }

  // --- list_projects ----------------------------------------------------------

  test("list_projects shows only the owner's projects, marking unpublished ones", async () => {
    const result = await listProjectsTool(OWNER_ID);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("demo");
    expect(result.text).toContain("not published yet");
    expect(result.text).not.toContain("their-shop");
  });

  test("list_projects names a published project by its one address", async () => {
    // The project address is the site and where remarks are left, so a
    // published project gets no second link beside it.
    await publishSite("demo", SITE_FILES);
    const result = await listProjectsTool(OWNER_ID);
    expect(result.text).toContain("site: demo.birta.orb.local");
    expect(result.text).not.toContain(" — draft:");
    expect(result.text).not.toContain(" — review:");
    expect(result.text).not.toContain("/remarks/");
  });

  test("list_projects names the caller's role in a project shared with them", async () => {
    // A member's agent sees the shared project with its role, so it
    // knows what it may do there before trying.
    const [theirs] = await db.select().from(schema.project).where(eq(schema.project.slug, "their-shop"));
    await db.insert(schema.projectAccess).values({
      id: "grant-1",
      projectId: theirs.id,
      userId: OWNER_ID,
      role: "comment",
    });
    const result = await listProjectsTool(OWNER_ID);
    expect(result.text).toContain("their-shop");
    expect(result.text).toContain("shared with you by u2@example.com, your role: can comment");
  });

  test("list_projects with no projects suggests creating one", async () => {
    await seedUser(db, "u3", "u3@example.com");
    const result = await listProjectsTool("u3");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("No projects yet");
  });

  test("list_projects reflects the last publish outcome, ignoring a later draft", async () => {
    await publishSite("demo", SITE_FILES);
    // A fresh draft must not become the card's "last publish" line.
    await createVersionTool(OWNER_ID, "demo");
    const result = await listProjectsTool(OWNER_ID);
    expect(result.text).toContain("last published");
    expect(result.text).toContain("(success)");
  });

  // --- storage layout ----------------------------------------------------------

  test("publishing a draft lays down the version's files and the live copy", async () => {
    const result = await publishSite("demo", SITE_FILES, "first take");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Published version 1. Live at: https://demo.birta.orb.local");
    // The one address handed back is the project address —
    // the live site and where remarks are left; there is no separate remarks link.
    expect(result.text).toContain("Give the owner the project address");
    expect(result.text).toContain("https://demo.birta.orb.local/");
    expect(result.text).not.toContain("/remarks/");

    const rows = await publicationsOf("demo");
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("success");
    expect(rows[0].version).toBe(1);
    expect(rows[0].description).toBe("first take");
    expect(await activeIdOf("demo")).toBe(rows[0].id);
    const token = rows[0].token;
    if (token === null) throw new Error("published version has no token");

    // The version keeps its own copy in both buckets, and the live copy is what serves.
    const layoutOf = (bucket: string): string[] =>
      bucketKeys(bucket).filter((k) => k.includes(token)).map((k) => k.replace(token, "<token>"));
    const versionFiles = ["demo/versions/<token>/assets/app.css", "demo/versions/<token>/index.html"];
    expect(layoutOf("sites")).toEqual(versionFiles);
    expect(layoutOf("sources")).toEqual(versionFiles);
    expect(bucketKeys("sites")).toContain("demo/current/index.html");
  });

  // --- list_versions ----------------------------------------------------------

  test("list_versions renders the published history with the live marker", async () => {
    await publishSite("demo", SITE_FILES, "v1 note");
    // Another page: a draft equal to the live version is not published.
    await publishSite("demo", [...SITE_FILES, { path: "about.html", content: "<p>About</p>" }]);
    const result = await listVersionsTool(OWNER_ID, "demo");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Versions of demo (newest first):");
    expect(result.text).toContain("version 2");
    expect(result.text).toContain("— live now");
    expect(result.text).toContain("v1 note");
    // Each version has its own token-only address; the live one takes
    // remarks, a past one only shows the site as it was.
    expect(result.text).toContain("Address of this version");
    expect(result.text).toContain("Address of this past version");
    expect(result.text).not.toContain("--");
    // No draft exists after publishing, so the history shows no DRAFT line.
    expect(result.text).not.toContain("DRAFT");
  });

  test("a draft equal to the live version is not published", async () => {
    // An agent whose edit never landed used to publish a version that changed nothing.
    await publishSite("demo", SITE_FILES);
    const again = await publishSite("demo", SITE_FILES);
    expect(again.isError).toBe(false);
    expect(again.text).toContain("Nothing was published");
    const history = await listVersionsTool(OWNER_ID, "demo");
    expect(history.text).toContain("DRAFT");
  });

  test("a name longer than the cap is cut at a word and the answer says so", async () => {
    const long = "A very long project name that an agent wrote as a whole sentence about the site";
    const created = await createProjectTool(OWNER_ID, { name: long, address: "long-name" });
    expect(created.isError).toBe(false);
    expect(created.text).toContain("so it was cut to \"A very long project name that an agent wrote as a whole\"");
  });

  test("create_project tells only an outside agent that the password is the owner's alone", async () => {
    const outside = await createProjectTool(OWNER_ID, { name: "Outside pw", address: "outside-pw" });
    expect(outside.text).toContain("set only by the owner");
    const panel = await createProjectTool(OWNER_ID, { name: "Panel pw", address: "panel-pw" }, true);
    expect(panel.text).not.toContain("set only by the owner");
    expect(panel.text).toContain("set_project_access also sets and removes a password");
  });

  test("list_versions before any version explains the empty history", async () => {
    const result = await listVersionsTool(OWNER_ID, "demo");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("No versions yet");
  });

  test("list_versions denies foreign projects with the non-probing message", async () => {
    const result = await listVersionsTool(OWNER_ID, "their-shop");
    expect(result.isError).toBe(true);
    expect(result.text).toContain('No project with the address "their-shop"');
  });

  // --- rollback -------------------------------------------------------------------

  test("rollback makes a stored version live again and syncs the live copy", async () => {
    await publishSite("demo", [{ path: "index.html", content: "version one" }]);
    await publishSite("demo", [{ path: "index.html", content: "version two" }]);
    const rows = await publicationsOf("demo");
    const first = rows[0];

    const result = await rollbackTool(OWNER_ID, "demo", 1);
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Rolled back to version 1.");
    expect(result.text).toContain("Live at: https://demo.birta.orb.local");
    expect(await activeIdOf("demo")).toBe(first.id);
    const current = store.buckets.get("sites")?.get("demo/current/index.html");
    expect(dec.decode(current ?? new Uint8Array())).toBe("version one");
  });

  test("rollback to the live version is refused", async () => {
    await publishSite("demo", SITE_FILES);
    const result = await rollbackTool(OWNER_ID, "demo", 1);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("already live");
  });

  test("rollback to an unknown version number is refused with guidance", async () => {
    await publishSite("demo", SITE_FILES);
    const result = await rollbackTool(OWNER_ID, "demo", 99);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("No such version");
  });

  test("rollback denies foreign projects with the non-probing message", async () => {
    const result = await rollbackTool(OWNER_ID, "their-shop", 1);
    expect(result.isError).toBe(true);
    expect(result.text).toContain('No project with the address "their-shop"');
  });

  // --- create_project ------------------------------------------

  test("create_project derives the address from the name it was given", async () => {
    // The main agent path: the owner said a name out loud, no address was chosen.
    const result = await createProjectTool(OWNER_ID, { name: "Pâtisserie Maria" });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('Created project "Pâtisserie Maria"');
    // The answer names both, so the agent can say where the site will open.
    expect(result.text).toContain("patisserie-maria");
    expect(result.text).toContain("patisserie-maria.birta.orb.local");

    const list = await listProjectsTool(OWNER_ID);
    expect(list.text).toContain("Pâtisserie Maria");
    expect(list.text).toContain("address: patisserie-maria");
  });

  test("create_project takes an explicit address as given", async () => {
    const result = await createProjectTool(OWNER_ID, { name: "Pâtisserie Maria", address: "maria" });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("maria.birta.orb.local");
    const [proj] = await db
      .select()
      .from(schema.project)
      .where(eq(schema.project.slug, "maria"));
    expect(proj.name).toBe("Pâtisserie Maria");
  });

  test("create_project trims the name and owns it to the caller", async () => {
    const result = await createProjectTool(OWNER_ID, { name: "  spaced-shop  " });
    expect(result.isError).toBe(false);
    const [proj] = await db
      .select()
      .from(schema.project)
      .where(eq(schema.project.slug, "spaced-shop"));
    expect(proj.userId).toBe(OWNER_ID);
    expect(proj.name).toBe("spaced-shop");
  });

  test("create_project refuses a taken or frozen address with the shared wording", async () => {
    // "demo" already exists for OWNER_ID (seeded in beforeEach).
    const result = await createProjectTool(OWNER_ID, { name: "Another shop", address: "demo" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("already taken");
  });

  test("the built-in agent takes the first free suffixed address and says so", async () => {
    const first = await createProjectTool(OWNER_ID, { name: "Shop two", address: "demo" }, true);
    expect(first.isError).toBe(false);
    expect(first.text).toContain('The address "demo" was taken, so the project got "demo-2"');
    const second = await createProjectTool(OWNER_ID, { name: "Shop three", address: "demo" }, true);
    expect(second.text).toContain('"demo-3"');
    // A free address is taken as asked, with no sentence about it.
    const free = await createProjectTool(OWNER_ID, { name: "Shop free", address: "free-one" }, true);
    expect(free.text).not.toContain("was taken");
  });

  test("a suffixed address still fits the length limit and never ends in two hyphens", () => {
    expect(suffixedSlug("a".repeat(63), 2)).toBe(`${"a".repeat(61)}-2`);
    expect(suffixedSlug("shop-", 2)).toBe("shop-2");
    expect(suffixedSlug("shop", 51)).toBeNull();
  });

  test("create_project refuses a name the caller already uses, talking about the name", async () => {
    const result = await createProjectTool(OWNER_ID, { name: "demo", address: "other-address" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("already have a project with that name");
    const rows = await db.select().from(schema.project).where(eq(schema.project.userId, OWNER_ID));
    expect(rows.map((r) => r.slug).sort()).toEqual(["demo"]);
  });

  test("create_project refuses a name no address can be derived from", async () => {
    const result = await createProjectTool(OWNER_ID, { name: "🎂🎂" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Pass the address explicitly");
    const rows = await db.select().from(schema.project).where(eq(schema.project.userId, OWNER_ID));
    expect(rows.map((r) => r.slug).sort()).toEqual(["demo"]);
  });

  test("create_project refuses an invalid explicit address without creating it", async () => {
    const result = await createProjectTool(OWNER_ID, { name: "Bad shop", address: "Bad Address" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("site address");
    const rows = await db.select().from(schema.project).where(eq(schema.project.userId, OWNER_ID));
    expect(rows.map((r) => r.slug).sort()).toEqual(["demo"]);
  });

  // --- rename_project ------------------------------------------------

  test("rename_project renames by address and reports the unchanged address", async () => {
    const result = await renameProjectTool(OWNER_ID, "demo", "Pâtisserie Maria");
    expect(result.isError).toBe(false);
    expect(result.text).toContain('Renamed the project to "Pâtisserie Maria"');
    expect(result.text).toContain("demo.birta.orb.local");

    const [proj] = await db.select().from(schema.project).where(eq(schema.project.slug, "demo"));
    expect(proj.name).toBe("Pâtisserie Maria");
  });

  test("rename_project refuses a foreign project and a name already in use", async () => {
    const foreign = await renameProjectTool(OWNER_ID, "their-shop", "Mine now");
    expect(foreign.isError).toBe(true);
    expect(foreign.text).toContain('No project with the address "their-shop"');

    await createProjectTool(OWNER_ID, { name: "Bakery", address: "bakery" });
    const taken = await renameProjectTool(OWNER_ID, "bakery", "demo");
    expect(taken.isError).toBe(true);
    expect(taken.text).toContain("already have a project with that name");
  });

  test("a padded address still resolves — agents paste with whitespace", async () => {
    const renamed = await renameProjectTool(OWNER_ID, "  demo  ", "Pâtisserie Maria");
    expect(renamed.isError).toBe(false);
    const stats = await statsTool(OWNER_ID, " demo ");
    expect(stats.isError).toBe(false);
  });

  test("rename_project refuses an empty name", async () => {
    const result = await renameProjectTool(OWNER_ID, "demo", "   ");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("1–60 characters");
  });

  // --- addressing by name instead of address ---------------------

  test("a tool given the project NAME says which address to use instead", async () => {
    await renameProjectTool(OWNER_ID, "demo", "Pâtisserie Maria");
    const result = await statsTool(OWNER_ID, "Pâtisserie Maria");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("is a project name, not its address");
    expect(result.text).toContain('"demo"');
  });

  test("the name hint never leaks another owner's project", async () => {
    await renameProjectTool(OTHER_ID, "their-shop", "Their Bakery");
    const result = await statsTool(OWNER_ID, "Their Bakery");
    expect(result.isError).toBe(true);
    expect(result.text).not.toContain("their-shop");
    expect(result.text).toContain("Projects are addressed by their site address");
  });

  // --- stats ---------------------------------------------------------

  test("stats returns the total and an adaptive breakdown for a published project", async () => {
    await publishSite("demo", SITE_FILES);
    const projId = await projectIdOf("demo");
    const today = dayKey(new Date(), "UTC");
    await db.insert(schema.visitDaily).values([
      { projectId: projId, day: today, visitorHash: "h1" },
      { projectId: projId, day: today, visitorHash: "h2" },
      { projectId: projId, day: shiftDay(today, -1), visitorHash: "h1" },
    ]);

    const result = await statsTool(OWNER_ID, "demo", "week");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Visitors of demo — last 7 days: 3");
    expect(result.text).toContain("By day:");
    expect(result.text).toContain(`- ${today}: 2`);
  });

  test("stats defaults to the quarter window", async () => {
    await publishSite("demo", SITE_FILES);
    const result = await statsTool(OWNER_ID, "demo");
    expect(result.isError).toBe(false);
    // No visits seeded → the no-visits empty state, worded for the quarter.
    expect(result.text).toContain("last 3 months");
  });

  test("stats explains the empty state for a never-published project", async () => {
    const result = await statsTool(OWNER_ID, "demo");
    expect(result.isError).toBe(false);
    expect(result.text).toContain("has not been published yet");
  });

  test("stats denies foreign projects with the non-probing message", async () => {
    const result = await statsTool(OWNER_ID, "their-shop");
    expect(result.isError).toBe(true);
    expect(result.text).toContain('No project with the address "their-shop"');
  });
});
