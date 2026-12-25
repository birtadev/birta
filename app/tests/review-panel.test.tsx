// The version-history mark: the project's open remarks are
// counted once in the header, beside the link to the project's address, where remarks
// are left; the rows carry none.
//
// Rendered to markup against a real (pglite) database, so the count comes from the
// same query the panel runs; no DOM is needed for that. The Lingui macro is
// compile-time only — Next transforms it, `bun test` does not — so it is replaced by
// the runtime stand-in; the assertions are therefore about which branch renders, not
// about translation.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { versionAddressLabel } from "@/lib/projects/version-address";
import {
  createProject,
  setActivePublication,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";
import { createThread, setThreadResolved } from "@/lib/review/writes";

import * as linguiStandIn from "./helpers/lingui-macro";
import { makeEnvHelpers } from "./helpers/env";
import { account } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

// Module mocks are global to the whole run and cannot be undone, so they are declared
// once, here, and made to read the current test's state through a function — a mock
// registered inside beforeEach would keep answering with this file's project for
// every file loaded after it.
mock.module("@lingui/react/macro", () => linguiStandIn);
// The page calls it for the server-side catalog; there is no catalog here.
mock.module("@/app/i18n/initLingui", () => ({ initLingui: () => undefined }));
mock.module("@/app/i18n/initOwnerLingui", () => ({ initOwnerLingui: () => undefined }));
// The guard is auth and redirects; this test is about what the tab renders. Both entry
// points are provided even though this file uses one: the stub answers for every file
// loaded after this one, and a missing export there is a link error, not a fallback.
mock.module("@/app/app/projects/[slug]/guard", () => ({
  requireProject: () => Promise.resolve(tab()),
  requireLiveProject: () => Promise.resolve(tab()),
}));
// A client component that wants the app router — out of scope for this tab's markup.
mock.module("@/app/app/projects/[slug]/rollback-button", () => ({
  RollbackButton: () => null,
}));

const ENV = { SITE_BASE_DOMAIN: "pages.example", BETTER_AUTH_URL: "https://instance.example" };
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;
let commented: VersionRow;
let quiet: VersionRow;

/** The project the mocked guard hands the page, as the current test has it. */
function tab(): { project: Project; role: "owner"; viewerId: string } {
  // The guard hands over the row plus how the reader reaches it; this tab
  // is read by the project's owner.
  return {
    project: { ...project, activePublicationId: commented.id },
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
  quiet = await recordVersion(project.id, "nothing to say", "", "owner", 1024);
  commented = await recordVersion(project.id, "marked up", "", "owner", 1024);
  await setActivePublication(project.id, commented.id);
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
  const tree = await page.default({ params: Promise.resolve({ slug: "cake" }) });
  return renderToStaticMarkup(tree);
}

/** Leave one remark on a version, optionally already closed. */
async function remark(on: VersionRow, resolved = false): Promise<void> {
  const thread = await createThread(
    { projectId: on.projectId, publicationId: on.id, version: on.version },
    account("owner"),
    { page: "/", selector: "h1", label: "h1 · «Ceramics»", body: "Shorter, please" },
  );
  if (resolved) await setThreadResolved(on.projectId, thread.id, "owner", true);
}

// The mark is a pill, so it is the pill's own text that is asserted — the tab's
// standing description mentions remarks too, and matching the bare word would pass
// on that instead.
const PILL = /<span class="inline-flex[^"]*">(\d+ remarks?)<\/span>/g;

/** Every count the rendered tab actually shows, in page order. */
function marks(html: string): string[] {
  return [...html.matchAll(PILL)].map((match) => match[1] ?? "");
}

test("the project's open remarks are counted once, in the header, whatever version they were left on", async () => {
  await remark(commented);
  await remark(commented);
  await remark(quiet);
  expect(marks(await renderTab())).toEqual(["3 remarks"]);
});

test("resolving one takes it out of the count", async () => {
  await remark(commented);
  await remark(commented, true);
  expect(marks(await renderTab())).toEqual(["1 remark"]);
});

test("a project whose remarks are all closed carries no mark", async () => {
  await remark(quiet, true);
  expect(marks(await renderTab())).toEqual([]);
});

test("the history offers no second address to comment on, and each row opens its version", async () => {
  const html = await renderTab();
  expect(marks(html)).toEqual([]);
  // A published project has one address, opened from the project header; the history
  // adds no link of its own to comment on.
  expect(html).not.toContain("https://cake.pages.example/");
  expect(html).not.toContain("Review &amp; comment");
  expect(html).not.toContain("/remarks/");
  // Each version keeps its own address, made of its token alone.
  expect(html).toContain(`https://${versionAddressLabel(commented.token)}.pages.example`);
});
