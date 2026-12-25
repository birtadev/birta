// The draft row on the Versions tab: a project with a round of edits in
// progress shows it above the history — what changed, its number, when it was last
// edited, how many remarks are still open on it — and a project without one shows
// nothing at all.
//
// Rendered to markup against a real (pglite) database, so what is asserted is what a
// reader receives. The Lingui macro is compile-time only, so it is replaced by the
// runtime stand-in; the assertions are about which branch renders, not translation.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as navigation from "next/navigation";

import { setTestDb } from "@/lib/db";
import { versionAddressLabel } from "@/lib/projects/version-address";
import {
  createDraft,
  createProject,
  refillDraft,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { createThread } from "@/lib/review/writes";

import * as linguiStandIn from "./helpers/lingui-macro";
import { makeEnvHelpers } from "./helpers/env";
import { account } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Module mocks are global to the whole run and cannot be undone, so they are declared
// once, here, and read the current test's state through a function.
mock.module("@lingui/react/macro", () => linguiStandIn);
mock.module("@/app/i18n/initLingui", () => ({ initLingui: () => undefined }));
mock.module("@/app/i18n/initOwnerLingui", () => ({ initOwnerLingui: () => undefined }));
mock.module("@/app/app/projects/[slug]/guard", () => ({
  requireProject: () => Promise.resolve(tab()),
  requireLiveProject: () => Promise.resolve(tab()),
}));
// A client component that wants the app router — out of scope for this tab's markup.
mock.module("@/app/app/projects/[slug]/rollback-button", () => ({ RollbackButton: () => null }));
// The draft's own controls are NOT stubbed: a module mock is global to the whole run,
// and stubbing them here would leave the file that tests them rendering nothing. The
// router they ask for is answered instead, which is all they need to render.
mock.module("next/navigation", () => ({
  ...navigation,
  useRouter: () => ({ refresh: () => undefined }),
}));

const ENV = { SITE_BASE_DOMAIN: "pages.example", BETTER_AUTH_URL: "https://instance.example" };
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;
let live: VersionRow;

/** The project the mocked guard hands the page, as the current test has it. */
function tab(): { project: Project; role: "owner"; viewerId: string } {
  return {
    project: { ...project, activePublicationId: live.id },
    role: "owner",
    viewerId: "owner",
  };
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  project = await createProject("owner", { name: "Cake", slug: "cake" });
  live = await recordVersion(project.id, "the published one", "", "owner", 1024);
  await setActivePublication(project.id, live.id);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

/** Render the Versions tab to markup, the way a request would. */
async function renderTab(): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const page = await import("@/app/app/projects/[slug]/versions/page");
  return renderToStaticMarkup(await page.default({ params: Promise.resolve({ slug: "cake" }) }));
}

test("a project with no draft shows no draft row at all", async () => {
  const html = await renderTab();
  expect(html).toContain("Version history");
  expect(html).not.toContain(">Draft<");
  expect(html).not.toContain("Not on your site yet");
});

test("the draft row leads the tab with what changed, its number and when", async () => {
  const draft = await createDraft(project.id, live.id, "", "owner");
  // What an upload records about the round it just put into the draft.
  await refillDraft(draft.id, {
    siteRoot: "",
    description: "Rewrote the first screen",
    bytes: 2048,
    authorId: "owner",
  });

  const html = await renderTab();
  expect(html).toContain("Rewrote the first screen");
  expect(html).toContain(`v${draft.version}`);
  expect(html).toContain("edited just now");
  // The draft stands above the history, because it is the part still being decided.
  expect(html.indexOf("Rewrote the first screen")).toBeLessThan(html.indexOf("Version history"));
  // The one thing the owner has to be sure of before publishing.
  expect(html).toContain("Not on your site yet");
  expect(html).toContain(`https://${versionAddressLabel(draft.token)}.pages.example`);
});

test("a remark on the draft is counted in the history header, not on the draft row", async () => {
  const draft = await createDraft(project.id, null, "", "owner");
  await createThread(
    { projectId: project.id, publicationId: draft.id, version: draft.version },
    account("owner"),
    { page: "/", selector: "h1", label: "h1 · «Cake»", body: "Shorter, please" },
  );

  const html = await renderTab();
  // One count for the project, after the draft card.
  expect(html.split("1 remark").length - 1).toBe(1);
  expect(html.indexOf("1 remark")).toBeGreaterThan(html.indexOf("Version history"));
  // A draft nobody has written a note for says so rather than showing an empty line.
  expect(html).toContain("No note about this round of edits");
});
