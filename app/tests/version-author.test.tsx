// Who uploaded a version, and the one draft a
// project has however many people work on it. The signature rule is the one the review
// set for remarks — the account's name, or its email when it set none.
//
// The Lingui macro is compile-time only (Next transforms it, `bun test` does not), so
// the runtime stand-in renders the source labels; assertions are about those.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createDraftVersion } from "@/lib/publish/draft";
import { accountSignature, versionAuthors } from "@/lib/projects/authors";
import {
  createProject,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";

import * as linguiStandIn from "./helpers/lingui-macro";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Registered at import time, like every other module mock here: one registered inside
// beforeEach would keep answering for every file loaded after this one.
mock.module("@lingui/react/macro", () => linguiStandIn);
mock.module("@/app/i18n/initLingui", () => ({ initLingui: () => undefined }));
mock.module("@/app/i18n/initOwnerLingui", () => ({ initOwnerLingui: () => undefined }));
// The guard is auth and redirects; this file is about what the history renders. Both
// entry points are provided so a file loaded after this one still finds them.
mock.module("@/app/app/projects/[slug]/guard", () => ({
  requireProject: () => Promise.resolve(guarded()),
  requireLiveProject: () => Promise.resolve(guarded()),
}));
mock.module("@/app/app/projects/[slug]/rollback-button", () => ({
  RollbackButton: () => null,
}));

let db: TestDb;
let savedDomain: string | undefined;
let savedPanel: string | undefined;
let project: Project;
let live: VersionRow;

/** What the mocked guard hands the tab: the project, read by its owner. */
function guarded(): { project: Project; role: "owner"; viewerId: string } {
  return { project: { ...project, activePublicationId: live.id }, role: "owner", viewerId: "owner" };
}

beforeEach(async () => {
  db = await makeTestDb();
  savedDomain = process.env.SITE_BASE_DOMAIN;
  savedPanel = process.env.BETTER_AUTH_URL;
  process.env.SITE_BASE_DOMAIN = "pages.example";
  process.env.BETTER_AUTH_URL = "https://instance.example";
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  project = await createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
  live = await recordVersion(project.id, "the owner's own", "", "owner", 1024);
  await setActivePublication(project.id, live.id);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
  else process.env.SITE_BASE_DOMAIN = savedDomain;
  if (savedPanel === undefined) delete process.env.BETTER_AUTH_URL;
  else process.env.BETTER_AUTH_URL = savedPanel;
});

/** Render the Versions tab to markup, the way a request would. */
async function renderTab(): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const page = await import("@/app/app/projects/[slug]/versions/page");
  const tree = await page.default({ params: Promise.resolve({ slug: "cake-shop" }) });
  return renderToStaticMarkup(tree);
}

test("the signature is the account's name, and its email when it set none", async () => {
  expect(accountSignature("Anna", "anna@example.com")).toBe("Anna");
  expect(accountSignature("  ", "anna@example.com")).toBe("anna@example.com");
  expect(accountSignature(null, "anna@example.com")).toBe("anna@example.com");
});

test("a version carries whoever uploaded it, resolved at read time", async () => {
  const theirs = await recordVersion(project.id, "a member's", "", "anna", 1024);
  const authors = await versionAuthors([live, theirs]);
  expect(authors.get(theirs.id)).toBe("anna");
  expect(authors.get(live.id)).toBe("owner");

  // Renaming the account re-signs everything it did rather than leaving a stale copy.
  await db.update(schema.user).set({ name: "Anna Brown" }).where(eq(schema.user.id, "anna"));
  expect((await versionAuthors([theirs])).get(theirs.id)).toBe("Anna Brown");

  // An account with no name of its own signs with its email.
  await db.update(schema.user).set({ name: "" }).where(eq(schema.user.id, "anna"));
  expect((await versionAuthors([theirs])).get(theirs.id)).toBe("anna@example.com");
});

test("a version with no author on record is signed by nobody rather than guessed", async () => {
  // Every row published before sharing existed is such a version.
  const legacy = await recordVersion(project.id, "before sharing", "", "owner", 1024);
  await db
    .update(schema.publication)
    .set({ authorId: null })
    .where(eq(schema.publication.id, legacy.id));

  const [row] = await db
    .select()
    .from(schema.publication)
    .where(eq(schema.publication.id, legacy.id));
  expect(row.authorId).toBeNull();
  expect(await versionAuthors([row])).toEqual(new Map());
});

test("the history signs a version somebody else uploaded, and leaves the owner's plain", async () => {
  await recordVersion(project.id, "the copy a member fixed", "", "anna", 1024);
  const html = await renderTab();

  expect(html).toContain("the copy a member fixed");
  // The signature is shown for the version that is not the project owner's…
  expect(html).toContain("by anna");
  // …and the owner's own version carries none: one person's project reads as before.
  expect(html.match(/by anna/g)).toHaveLength(1);
});

test("a second draft is refused and says who has the first one open", async () => {
  const first = await createDraftVersion(project, null, "anna");
  expect(first.kind).toBe("created");

  const forOwner = await createDraftVersion(project, null, "owner");
  expect(forOwner).toEqual({ kind: "draft-exists", version: 2, author: "anna" });

  // Their own draft needs no introduction.
  const forAnna = await createDraftVersion(project, null, "anna");
  expect(forAnna).toEqual({ kind: "draft-exists", version: 2, author: null });

  // The existing draft is untouched: one draft per project, whoever left it.
  const drafts = await db.select().from(schema.publication);
  expect(drafts.filter((d) => d.status === "draft")).toHaveLength(1);
});

test("the agent hears who has the draft open", async () => {
  await createDraftVersion(project, null, "anna");
  const { createVersionTool } = await import("@/lib/mcp/version-tools");
  const refused = await createVersionTool("owner", "cake-shop");
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("A draft already exists");
  expect(refused.text).toContain("created by anna");
});
