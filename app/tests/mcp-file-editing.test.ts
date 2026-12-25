// The online MCP draft + file-editing flow: create a draft, edit its
// files one at a time, publish by number, delete versions. Exercises the tool
// bodies over a pglite DB and the in-memory buckets, so it covers the real
// repo, storage and validation paths without a transport.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { decodeBinary, encodeBinary } from "@/lib/projects/binary-text";
import {
  createProject,
  findActiveProjectBySlug,
  findDraft,
  type VersionRow,
} from "@/lib/projects/repo";
import { findPublicationByToken } from "@/lib/projects/version-lookup";
import { serveProjectFile } from "@/lib/site/serve";
import {
  deleteFileTool,
  editFileTool,
  listFilesTool,
  moveFileTool,
  readFileTool,
  replaceLinesTool,
  writeFileTool,
} from "../lib/mcp/file-tools";
import { rollbackTool } from "../lib/mcp/tools";
import {
  createVersionTool,
  deleteVersionTool,
  listVersionsTool,
  publishVersionTool,
} from "../lib/mcp/version-tools";

import { makeEnvHelpers } from "./helpers/env";
import { publishPackage } from "./helpers/versions";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const enc = new TextEncoder();

// A real 1×1 PNG, as an agent would send it: one base64 line, short enough that
// its own line count is predictable in assertions.
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const PNG_BYTES = decodeBinary(PNG_BASE64) ?? new Uint8Array();

const OWNER_ID = "u1";
const OTHER_ID = "u2";

const VALID_ENV: Record<string, string> = {
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  SITE_BASE_DOMAIN: "birta.orb.local",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  LOG_LEVEL: "error",
  APP_ENV: "development",
  BETTER_AUTH_URL: "https://instance.example",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

describe("online MCP draft file editing", () => {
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

  async function projectIdOf(name: string): Promise<string> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, name));
    return proj.id;
  }

  async function draftOf(name: string): Promise<VersionRow> {
    const draft = await findDraft(await projectIdOf(name));
    if (!draft) throw new Error(`no draft for ${name}`);
    return draft;
  }

  async function activeIdOf(name: string): Promise<string | null> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, name));
    return proj?.activePublicationId ?? null;
  }

  function siteKey(key: string): Uint8Array | undefined {
    return store.buckets.get("sites")?.get(key);
  }

  function sourceKey(key: string): Uint8Array | undefined {
    return store.buckets.get("sources")?.get(key);
  }

  // Build the first version from an empty draft — the bootstrap path.
  async function bootstrapFirstVersion(): Promise<void> {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>v1</h1>");
    await writeFileTool(OWNER_ID, "demo", draft.version, "assets/app.css", "body{}");
    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(false);
  }

  // --- bootstrap + publish ------------------------------------------------------

  test("an empty draft bootstraps a project's first published version", async () => {
    const created = await createVersionTool(OWNER_ID, "demo");
    expect(created.isError).toBe(false);
    expect(created.text).toContain("Created draft version 1 from scratch");

    const draft = await draftOf("demo");
    const write = await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>hi</h1>");
    expect(write.isError).toBe(false);
    expect(write.text).toContain("Created index.html");

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version, "launch");
    expect(pub.isError).toBe(false);
    expect(pub.text).toContain("Published version 1. Live at: https://demo.birta.orb.local");

    // The draft became the active, published version; no draft remains.
    expect(await findDraft(await projectIdOf("demo"))).toBeNull();
    expect(await activeIdOf("demo")).toBe(draft.id);
    // The served build reached the live copy.
    expect(siteKey("demo/current/index.html")).toBeDefined();
  });

  test("a blank description is stored as none at all", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>hi</h1>");

    // Whitespace is what an agent sends when it has nothing to say; stored as "" it
    // would print in the panel's feed as a version line trailing into a dash.
    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version, "   ");
    expect(pub.isError).toBe(false);

    const [row] = await db
      .select({ description: schema.publication.description })
      .from(schema.publication)
      .where(eq(schema.publication.id, draft.id));
    expect(row?.description).toBeNull();
  });

  test("publishing a draft with no start page at the root is rejected and the draft persists", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const write = await writeFileTool(OWNER_ID, "demo", draft.version, "about.html", "<h1>about</h1>");
    // The write succeeds and says what publishing will still need.
    expect(write.isError).toBe(false);
    expect(write.text).toContain("still has no start page (index.html or index.md)");

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(true);
    expect(pub.text).toContain("can't be published");
    expect(pub.text).toContain("index.html or index.md at the root of the package");
    // Still a draft, ready to fix.
    const still = await findDraft(await projectIdOf("demo"));
    expect(still?.version).toBe(draft.version);
    expect(await activeIdOf("demo")).toBeNull();
  });

  test("markdown documents are ordinary draft files, and index.md alone makes the site publishable", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const notes = await writeFileTool(OWNER_ID, "demo", draft.version, "NOTES.MD", "# Notes\n");
    expect(notes.isError).toBe(false);
    expect(notes.text).toContain("still has no start page");
    const index = await writeFileTool(OWNER_ID, "demo", draft.version, "index.md", "---\nt: 1\n---\n# Home\n");
    expect(index.isError).toBe(false);
    expect(index.text).not.toContain("still has no start page");
    // Read back as written, metadata block included.
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "index.md", 1, 10);
    expect(read.text).toContain("t: 1");

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(false);
    expect(await activeIdOf("demo")).not.toBeNull();
  });

  test("a dist/ path from the old convention is an ordinary file, and publish says so", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const write = await writeFileTool(OWNER_ID, "demo", draft.version, "dist/index.html", "<h1>hi</h1>");
    expect(write.isError).toBe(false);

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(true);
    // The refusal names the file that was probably meant to be the start page.
    expect(pub.text).toContain("Found dist/index.html");
    // The file itself is kept — the name carries no special meaning any more.
    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("dist/index.html");
  });

  test("write_file refuses a project source type and leaves the draft intact", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>hi</h1>");

    const refused = await writeFileTool(OWNER_ID, "demo", draft.version, "app/App.tsx", "export {}");
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("app/App.tsx");
    expect(refused.text).toContain("part of the site");

    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("index.html");
    expect(list.text).not.toContain("App.tsx");
  });

  test("a written file lands in both buckets and is read back from the sources one", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "assets/app.css", "body{}");

    // Sources keep the package path; the served mirror is what the preview reads.
    expect(sourceKey(`demo/versions/${draft.token}/assets/app.css`)).toBeDefined();
    expect(siteKey(`demo/versions/${draft.token}/assets/app.css`)).toBeDefined();

    const del = await deleteFileTool(OWNER_ID, "demo", draft.version, "assets/app.css");
    expect(del.isError).toBe(false);
    expect(sourceKey(`demo/versions/${draft.token}/assets/app.css`)).toBeUndefined();
    expect(siteKey(`demo/versions/${draft.token}/assets/app.css`)).toBeUndefined();
  });

  // --- one draft at a time ------------------------------------------------------

  test("a second create_version is refused while a draft exists", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const second = await createVersionTool(OWNER_ID, "demo");
    expect(second.isError).toBe(true);
    expect(second.text).toContain("A draft already exists (version 1)");
  });

  test("create_version from an unknown version is refused", async () => {
    const result = await createVersionTool(OWNER_ID, "demo", 42);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("No version 42");
  });

  // --- reading ------------------------------------------------------------------

  test("read_file returns a window of lines with the total count", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const body = Array.from({ length: 8 }, (_, i) => `row ${i + 1}`).join("\n");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", body);

    const read = await readFileTool(OWNER_ID, "demo", draft.version, "index.html", 3, 2);
    expect(read.isError).toBe(false);
    expect(read.text).toContain("lines 3–4 of 8");
    expect(read.text).toContain("3\trow 3\n4\trow 4");
    expect(read.text).not.toContain("row 5");
  });

  test("read_file on a missing path explains, not fabricates", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "nope.html", 1, 5);
    expect(read.isError).toBe(true);
    expect(read.text).toContain("No file nope.html");
  });

  // --- editing ------------------------------------------------------------------

  test("edit_file replaces a unique fragment without resending the file", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>old</h1>");

    const edit = await editFileTool(OWNER_ID, "demo", draft.version, "index.html", "old", "new", false);
    expect(edit.isError).toBe(false);
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "index.html", 1, 5);
    expect(read.text).toContain("<h1>new</h1>");
  });

  test("edit_file refuses a missing or ambiguous fragment", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "a a");

    const missing = await editFileTool(OWNER_ID, "demo", draft.version, "index.html", "z", "y", false);
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("wasn't found");

    const ambiguous = await editFileTool(OWNER_ID, "demo", draft.version, "index.html", "a", "b", false);
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.text).toContain("appears 2 times");
    expect(ambiguous.text).toContain("replace_lines");
  });

  test("edit_file with replace_all changes every occurrence", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "old old old");

    const edit = await editFileTool(OWNER_ID, "demo", draft.version, "index.html", "old", "new", true);
    expect(edit.isError).toBe(false);
    expect(edit.text).toContain("3 occurrence");
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "index.html", 1, 5);
    expect(read.text).toContain("new new new");
    expect(read.text).not.toContain("old");
  });

  test("replace_lines swaps a line range", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "one\ntwo\nthree");

    const replace = await replaceLinesTool(OWNER_ID, "demo", draft.version, "index.html", 2, 1, "TWO");
    expect(replace.isError).toBe(false);
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "index.html", 1, 5);
    expect(read.text).toContain("1\tone\n2\tTWO\n3\tthree");
  });

  test("write_file refuses an unsafe path or a disallowed file type", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");

    const escape = await writeFileTool(OWNER_ID, "demo", draft.version, "../secret", "x");
    expect(escape.isError).toBe(true);

    // Every file of this draft is part of the site, so a non-web type
    // has no place in it at all — not even outside a build folder.
    const disallowed = await writeFileTool(OWNER_ID, "demo", draft.version, "app.exe", "x");
    expect(disallowed.isError).toBe(true);
    expect(disallowed.text).toContain("isn't served on a site");
  });

  test("write_file refuses content over the per-file byte limit, storing nothing", async () => {
    // Tiny cap just for this case; afterEach's restoreEnv resets MAX_FILE_BYTES.
    process.env.MAX_FILE_BYTES = "16";
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");

    const write = await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "x".repeat(64));
    expect(write.isError).toBe(true);
    expect(write.text).toContain("per-file limit");
    expect(siteKey(`demo/versions/${draft.token}/index.html`)).toBeUndefined();
  });

  test("path traversal is refused on the read and edit tools", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const read = await readFileTool(
      OWNER_ID,
      "demo",
      draft.version,
      "../../their-shop/current/index.html",
      1,
      5,
    );
    expect(read.isError).toBe(true);
    expect(read.text).toContain("can't be used");

    const edit = await editFileTool(OWNER_ID, "demo", draft.version, "../evil.html", "a", "b", false);
    expect(edit.isError).toBe(true);
    expect(edit.text).toContain("can't be used");
  });

  test("an empty path is refused, not resolved to the version prefix", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const read = await readFileTool(OWNER_ID, "demo", draft.version, "", 1, 5);
    expect(read.isError).toBe(true);
    expect(read.text).toContain("can't be used");
    const edit = await editFileTool(OWNER_ID, "demo", draft.version, "", "a", "b", false);
    expect(edit.isError).toBe(true);
  });

  test("edit_file refuses a disallowed file type (checked before the file must exist)", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    const edit = await editFileTool(OWNER_ID, "demo", draft.version, "app.exe", "a", "b", false);
    expect(edit.isError).toBe(true);
    expect(edit.text).toContain("isn't served on a site");
  });

  // --- move / delete ------------------------------------------------------------

  test("move_file renames within the draft and refuses clobbering", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "old.html", "x");
    await writeFileTool(OWNER_ID, "demo", draft.version, "keep.html", "y");

    const move = await moveFileTool(OWNER_ID, "demo", draft.version, "old.html", "new.html");
    expect(move.isError).toBe(false);
    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("new.html");
    expect(list.text).not.toContain("old.html");

    const clobber = await moveFileTool(OWNER_ID, "demo", draft.version, "new.html", "keep.html");
    expect(clobber.isError).toBe(true);
    expect(clobber.text).toContain("already exists");
  });

  test("delete_file removes only the named file", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "x");
    await writeFileTool(OWNER_ID, "demo", draft.version, "assets/a.css", "y");

    const del = await deleteFileTool(OWNER_ID, "demo", draft.version, "assets/a.css");
    expect(del.isError).toBe(false);
    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("index.html");
    expect(list.text).not.toContain("assets/a.css");
  });

  // --- create from a parent (carry-over) ----------------------------------------

  test("create_version from a parent copies files and preserves binaries", async () => {
    await bootstrapFirstVersion();
    const [v1] = await db
      .select()
      .from(schema.publication)
      .where(eq(schema.publication.projectId, await projectIdOf("demo")));
    if (!v1.token || v1.version === null) throw new Error("v1 has no token/version");
    // A binary reached v1 via a zip publish on another surface; inject it into the
    // version's sources, which is what a draft copies and what reads look at.
    store.buckets.get("sources")?.set(`demo/versions/${v1.token}/logo.png`, enc.encode("PNGDATA"));

    const created = await createVersionTool(OWNER_ID, "demo", v1.version);
    expect(created.isError).toBe(false);
    expect(created.text).toContain(`as a copy of version ${v1.version}`);
    const draft = await draftOf("demo");

    // Text carried over and is editable; the binary carried over byte-for-byte
    // and reads as its encoded representation.
    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("index.html");
    expect(list.text).toContain("logo.png");
    expect(list.text).toContain("assets/app.css");

    const readBinary = await readFileTool(OWNER_ID, "demo", draft.version, "logo.png", 1, 5);
    expect(readBinary.isError).toBe(false);
    expect(readBinary.text).toContain("base64 lines 1–1 of 1");
    expect(readBinary.text).toContain(`1\t${encodeBinary(enc.encode("PNGDATA"))}`);
    expect(sourceKey(`demo/versions/${draft.token}/logo.png`)).toEqual(enc.encode("PNGDATA"));

    // The draft's own preview token resolves — it is viewable online.
    const resolved = await findPublicationByToken(draft.token);
    expect(resolved?.version.id).toBe(draft.id);
  });

  // --- editing guards on non-drafts ---------------------------------------------

  test("editing a published version is refused with guidance", async () => {
    await bootstrapFirstVersion();
    const edit = await editFileTool(OWNER_ID, "demo", 1, "index.html", "v1", "v2", false);
    expect(edit.isError).toBe(true);
    expect(edit.text).toContain("can't be edited");
    expect(edit.text).toContain("no draft yet");
  });

  // --- list_versions shows the draft --------------------------------------------

  test("list_versions shows the draft first with its parent and preview", async () => {
    await bootstrapFirstVersion();
    await createVersionTool(OWNER_ID, "demo", 1);
    const list = await listVersionsTool(OWNER_ID, "demo");
    expect(list.isError).toBe(false);
    expect(list.text).toContain("DRAFT (created from version 1)");
    expect(list.text).toContain("Not live: the project address goes on serving the last published version");
    expect(list.text).toContain("version 1"); // the published one still listed
  });

  // --- delete_version -----------------------------------------------------------

  test("delete_version discards a draft's uncommitted edits", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "x");

    const del = await deleteVersionTool(OWNER_ID, "demo", draft.version);
    expect(del.isError).toBe(false);
    expect(del.text).toContain("Deleted draft version");
    expect(await findDraft(await projectIdOf("demo"))).toBeNull();
  });

  test("the live version can't be deleted until another is made active", async () => {
    await bootstrapFirstVersion(); // version 1, active
    await createVersionTool(OWNER_ID, "demo", 1);
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>v2</h1>");
    await publishVersionTool(OWNER_ID, "demo", draft.version); // version 2, now active

    const refused = await deleteVersionTool(OWNER_ID, "demo", 2);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("can't be deleted while active");

    // Roll back to version 1, then version 2 can be deleted.
    await rollbackTool(OWNER_ID, "demo", 1);
    const deleted = await deleteVersionTool(OWNER_ID, "demo", 2);
    expect(deleted.isError).toBe(false);
    expect(deleted.text).toContain("Deleted version 2");
  });

  test("deleting a parent version clears the 'created from' mark on its children", async () => {
    await bootstrapFirstVersion(); // v1, active
    // Publish v2 so v1 is no longer active and can be deleted.
    await createVersionTool(OWNER_ID, "demo", 1);
    let draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>v2</h1>");
    await publishVersionTool(OWNER_ID, "demo", draft.version); // v2 active

    // A draft (v3) created from v1, which we then delete.
    await createVersionTool(OWNER_ID, "demo", 1);
    draft = await draftOf("demo");
    expect((await listVersionsTool(OWNER_ID, "demo")).text).toContain("created from version 1");

    const del = await deleteVersionTool(OWNER_ID, "demo", 1);
    expect(del.isError).toBe(false);

    const after = await listVersionsTool(OWNER_ID, "demo");
    expect(after.text).not.toContain("created from version 1");
    expect(after.text).toContain("DRAFT (created from scratch)");
  });

  // --- versions published with a separate build ----------------------

  /** Publish a version the way a coding agent does: a package with a separate build. */
  async function publishBuiltVersion(): Promise<void> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, "demo"));
    const outcome = await publishPackage(
      proj,
      {
        "dist/index.html": enc.encode("<h1>built</h1>"),
        "src/app.tsx": enc.encode("export {}"),
        "package.json": enc.encode("{}"),
      },
      "dist",
      OWNER_ID,
    );
    expect(outcome.kind).toBe("published");
  }

  test("a version published with a separate build keeps its sources readable", async () => {
    await publishBuiltVersion();
    const list = await listFilesTool(OWNER_ID, "demo", 1);
    expect(list.isError).toBe(false);
    // Sources, not the built site: the built dist/index.html is served, never read.
    expect(list.text).toContain("src/app.tsx");
    expect(list.text).toContain("package.json");
    expect(list.text).not.toContain("dist/index.html");

    const read = await readFileTool(OWNER_ID, "demo", 1, "src/app.tsx", 1, 5);
    expect(read.isError).toBe(false);
    expect(read.text).toContain("export {}");
  });

  test("a live site built from its sources is replaced by a fresh draft written here", async () => {
    await publishBuiltVersion(); // v1, built, live

    const created = await createVersionTool(OWNER_ID, "demo");
    expect(created.isError).toBe(false);
    const draft = await draftOf("demo");
    expect((await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>new</h1>")).isError).toBe(
      false,
    );

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(false);
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, "demo"));
    const [live] = await db
      .select()
      .from(schema.publication)
      .where(eq(schema.publication.id, proj.activePublicationId ?? ""));
    expect(live.version).toBe(draft.version);
    expect(live.siteRoot).toBe("");
  });

  test("a draft left over from before a built version went live can still be published", async () => {
    await bootstrapFirstVersion(); // v1 as one set, live
    await publishBuiltVersion(); // v2, built from sources, live
    expect((await rollbackTool(OWNER_ID, "demo", 1)).isError).toBe(false);
    expect((await createVersionTool(OWNER_ID, "demo", 1)).isError).toBe(false);
    const draft = await draftOf("demo");
    // The built version is live again while that draft is still open.
    expect((await rollbackTool(OWNER_ID, "demo", 2)).isError).toBe(false);

    expect((await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>x</h1>")).isError).toBe(false);
    expect((await publishVersionTool(OWNER_ID, "demo", draft.version)).isError).toBe(false);
  });

  test("a draft uploaded with a build is not edited file by file, in its own words", async () => {
    // What blocks the write is the DRAFT's own build, and a rollback would
    // not change that.
    await bootstrapFirstVersion(); // v1 as one set, live and editable
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, "demo"));
    const { uploadDraftPackage } = await import("@/lib/publish/upload");
    const stored = await uploadDraftPackage(
      proj,
      { "dist/index.html": enc.encode("<h1>built</h1>"), "src/a.ts": enc.encode("x") },
      "dist",
      null,
      OWNER_ID,
    );
    if (stored.kind !== "stored") throw new Error(`unexpected upload: ${stored.kind}`);

    const write = await writeFileTool(OWNER_ID, "demo", stored.version, "index.html", "<h1>x</h1>");
    expect(write.isError).toBe(true);
    expect(write.text).toContain(`Draft version ${stored.version} was uploaded with a build`);
    expect(write.text).toContain("create one from scratch");
    expect(write.text).not.toContain("rolling back");
    // Reading it is still allowed — the sources are what a reader wants anyway.
    expect((await listFilesTool(OWNER_ID, "demo", stored.version)).isError).toBe(false);
  });

  test("copying a version built from its sources is refused with the alternative", async () => {
    await publishBuiltVersion(); // v1, built, live
    const [v1] = await db
      .select()
      .from(schema.publication)
      .where(eq(schema.publication.version, 1));
    if (!v1.token) throw new Error("v1 has no token");
    // A one-set version goes live on top, so the refusal is about the parent alone.
    await bootstrapOneSetOverBuilt();

    const refused = await createVersionTool(OWNER_ID, "demo", 1);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("can't be copied here");
    expect(refused.text).toContain("from scratch");
  });

  /** Make a one-set version live again on a project whose latest publish was built. */
  async function bootstrapOneSetOverBuilt(): Promise<void> {
    const [proj] = await db.select().from(schema.project).where(eq(schema.project.name, "demo"));
    const outcome = await publishPackage(
      proj,
      { "index.html": enc.encode("<h1>plain</h1>") },
      "",
      OWNER_ID,
    );
    expect(outcome.kind).toBe("published");
  }

  test("file tools deny a foreign project with the non-probing message", async () => {
    const list = await listFilesTool(OWNER_ID, "their-shop", 1);
    expect(list.isError).toBe(true);
    expect(list.text).toContain('No project with the address "their-shop"');
  });

  // --- binary files ---------------------------------------------------

  test("write_file stores a binary file's bytes and reports its size", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");

    const write = await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);
    expect(write.isError).toBe(false);
    expect(write.text).toContain("logo.png");
    expect(write.text).toContain(`(${PNG_BYTES.byteLength} bytes)`);

    // Storage holds the real bytes, not the encoded text.
    expect(siteKey(`demo/versions/${draft.token}/logo.png`)).toEqual(PNG_BYTES);
    expect((await listFilesTool(OWNER_ID, "demo", draft.version)).text).toContain("logo.png");
  });

  test("a binary file sent in two parts publishes byte-for-byte", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", '<img src="logo.png">');

    // Cut the encoded text on a multiple of 4 characters, as the tool describes.
    const cut = 48;
    const first = await writeFileTool(
      OWNER_ID,
      "demo",
      draft.version,
      "logo.png",
      PNG_BASE64.slice(0, cut),
    );
    expect(first.isError).toBe(false);

    const read = await readFileTool(OWNER_ID, "demo", draft.version, "logo.png", 1, 5);
    expect(read.text).toContain("base64 lines 1–1 of 1");
    const rest = await replaceLinesTool(
      OWNER_ID,
      "demo",
      draft.version,
      "logo.png",
      2, // one past the end: append
      0,
      PNG_BASE64.slice(cut),
    );
    expect(rest.isError).toBe(false);
    expect(rest.text).toContain("line(s) now");

    const pub = await publishVersionTool(OWNER_ID, "demo", draft.version);
    expect(pub.isError).toBe(false);
    expect(siteKey("demo/current/logo.png")).toEqual(PNG_BYTES);
  });

  test("a binary file reads as encoded lines from a published version too", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>v1</h1>");
    await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);
    await publishVersionTool(OWNER_ID, "demo", draft.version);

    const read = await readFileTool(OWNER_ID, "demo", 1, "logo.png", 1, 5);
    expect(read.isError).toBe(false);
    expect(read.text).toContain("base64 lines 1–1 of 1");
    expect(read.text).toContain(`1\t${PNG_BASE64}`);
  });

  test("rewriting the same image path replaces it and keeps the other files", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", "<h1>v1</h1>");
    await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);

    const redrawn = encodeBinary(enc.encode("REDRAWN"));
    const again = await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", redrawn);
    expect(again.isError).toBe(false);
    expect(again.text).toContain("Overwrote logo.png");
    expect(siteKey(`demo/versions/${draft.token}/logo.png`)).toEqual(enc.encode("REDRAWN"));
    expect(siteKey(`demo/versions/${draft.token}/index.html`)).toEqual(enc.encode("<h1>v1</h1>"));
  });

  test("content that is not a valid encoded representation is refused, leaving the file as it was", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);

    for (const bad of ["not an image!", `${PNG_BASE64}${PNG_BASE64}`, "QUJDQ"]) {
      const refused = await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", bad);
      expect(refused.isError).toBe(true);
      // Says what is wrong; how to encode lives in the binary-files skill.
      expect(refused.text).toContain("is not valid base64");
    }
    // The previous content survived every refusal.
    expect(siteKey(`demo/versions/${draft.token}/logo.png`)).toEqual(PNG_BYTES);
  });

  test("the per-file limit applies to the file's own size, not its encoded length", async () => {
    // 16-byte cap: the PNG is over it, while 12 bytes (16 encoded characters) fit.
    process.env.MAX_FILE_BYTES = "16";
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");

    const tooBig = await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);
    expect(tooBig.isError).toBe(true);
    expect(tooBig.text).toContain("per-file limit");
    expect(siteKey(`demo/versions/${draft.token}/logo.png`)).toBeUndefined();

    const twelve = enc.encode("123456789012");
    const fits = await writeFileTool(
      OWNER_ID,
      "demo",
      draft.version,
      "small.png",
      encodeBinary(twelve),
    );
    expect(fits.isError).toBe(false);
    expect(siteKey(`demo/versions/${draft.token}/small.png`)).toEqual(twelve);
  });

  test("the published site serves the image with the type of its extension", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "index.html", '<img src="logo.png">');
    await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);
    await publishVersionTool(OWNER_ID, "demo", draft.version);

    const project = await findActiveProjectBySlug("demo");
    if (!project) throw new Error("no project");
    const res = await serveProjectFile(
      new Request("http://demo.birta.orb.local/logo.png"),
      project,
      ["logo.png"],
      // As a visitor of a project open by link reads it: the type is the question
      // here, not who is let in.
      { widget: false, open: true, indexable: false, confirmPage: async () => true },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    const served = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(served)).toEqual(Array.from(PNG_BYTES));
  });

  test("move_file and delete_file work on a binary path", async () => {
    await createVersionTool(OWNER_ID, "demo");
    const draft = await draftOf("demo");
    await writeFileTool(OWNER_ID, "demo", draft.version, "logo.png", PNG_BASE64);
    await writeFileTool(OWNER_ID, "demo", draft.version, "icon.png", PNG_BASE64);

    const move = await moveFileTool(OWNER_ID, "demo", draft.version, "logo.png", "img/logo.png");
    expect(move.isError).toBe(false);
    expect(siteKey(`demo/versions/${draft.token}/img/logo.png`)).toEqual(PNG_BYTES);
    expect(siteKey(`demo/versions/${draft.token}/logo.png`)).toBeUndefined();

    const del = await deleteFileTool(OWNER_ID, "demo", draft.version, "icon.png");
    expect(del.isError).toBe(false);
    const list = await listFilesTool(OWNER_ID, "demo", draft.version);
    expect(list.text).toContain("img/logo.png");
    expect(list.text).not.toContain("icon.png");
  });
});
