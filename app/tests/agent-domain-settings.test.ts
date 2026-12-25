// The online connection's own-domain tools:
// connect, check on demand, let go.
//
// Its own file, next to agent-project-settings.test.ts, for the reason the tool bodies
// are split the same way: the domain is a subject of its own — a state machine with two
// frequency budgets and a confirmation — and it is most of what there is to assert.
//
// Against pglite with the real queries, because what is promised is about state: a
// refused check must leave the domain alone, a first disconnect must change nothing, and
// a domain that went live elsewhere must stay waiting here.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { connectDomain, getDomainForProject, markDomainActive } from "@/lib/domains/repo";
import * as verify from "@/lib/domains/verify";
import { connectDomainTool, disconnectDomainTool, verifyDomainTool } from "@/lib/mcp/domain-tools";
import { projectSettingsTool } from "@/lib/mcp/settings-tools";
import { createProject, type Project } from "@/lib/projects/repo";

// Snapshot the real module at eval time: mock.module is global to the run and
// mock.restore() does not undo it, so afterEach has to put the real one back.
const realVerify = { ...verify };

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ENV: Record<string, string> = {
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta LLC",
  COMPANY_CONTACT_EMAIL: "hello@instance.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  DOMAIN_TARGET_IP: "203.0.113.10",
  DOMAIN_VERIFY_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_MAX: "10",
  // One check a minute per project — the rule itself, so the refusal is
  // exercised by asking twice rather than by a special value in one test.
  DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS: "60",
  DOMAIN_VERIFY_PROJECT_MAX: "1",
  ACCESS_GRANT_WINDOW_SECONDS: "300",
  ACCESS_GRANT_MAX: "20",
  ACCESS_CREATE_MAX: "100",
  ACCESS_SHARE_MAX: "40",
  INVITE_RECIPIENTS_WINDOW_SECONDS: "86400",
  INVITE_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: "200",
  INVITE_NEW_ACCOUNT_DAYS: "0",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

const OWNER = "owner";
const MEMBER = "anna";
const STRANGER = "bob";

let db: TestDb;
let saved: Map<string, string | undefined>;

/** Stub the DNS check so a verification is deterministic (no real resolution). */
function mockVerify(pointsToUs: boolean): void {
  mock.module("@/lib/domains/verify", () => ({
    checkDomainRecords: () => Promise.resolve({ verified: pointsToUs, seen: pointsToUs ? ["203.0.113.10"] : ["198.51.100.1"] }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "owner@example.com");
  await seedUser(db, MEMBER, "anna@example.com");
  await seedUser(db, STRANGER, "bob@example.com");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/domains/verify", () => realVerify);
});

/** The project every test works on, owned by OWNER. */
async function ownProject(): Promise<Project> {
  return await createProject(OWNER, { name: "Cake", slug: "cake" });
}

test("connecting a domain leaves it waiting and hands back the registrar values", async () => {
  const project = await ownProject();

  const answer = await connectDomainTool(OWNER, project.slug, "Shop.Example.com");
  expect(answer.isError).toBe(false);
  expect(answer.text).toContain("shop.example.com is connected and waiting");
  expect(answer.text).toContain("203.0.113.10");
  expect(answer.text).toContain("cake.pages.example");
  // The site does not open on it yet; the standard address is untouched.
  const row = await getDomainForProject(project.id);
  expect(row?.status).toBe("pending");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain(
    "cake.pages.example works as before",
  );
});

test("a project already carrying a domain is told which one it has", async () => {
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");

  const second = await connectDomainTool(OWNER, project.slug, "other.example.com");
  expect(second.isError).toBe(true);
  expect(second.text).toContain("shop.example.com");
  expect(second.text).toContain("disconnect");
  expect((await getDomainForProject(project.id))?.domain).toBe("shop.example.com");
});

test("something that is not a domain is refused with what one looks like", async () => {
  const project = await ownProject();

  for (const asked of ["", "not a domain", "https://shop.example.com", "cake.pages.example"]) {
    const refused = await connectDomainTool(OWNER, project.slug, asked);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("shop.example.com");
  }
  expect(await getDomainForProject(project.id)).toBeNull();
});

test("a domain live on another project cannot be connected here", async () => {
  const project = await ownProject();
  const theirs = await createProject(STRANGER, { name: "Mint", slug: "mint" });
  await connectDomain(STRANGER, theirs.slug, "shop.example.com");
  await markDomainActive(theirs.id);

  const refused = await connectDomainTool(OWNER, project.slug, "shop.example.com");
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("already active on another project");
  expect(await getDomainForProject(project.id)).toBeNull();
});

// Domains have no quota, so an account with one domain connects another.
test("an account that already has a domain connects a second one", async () => {
  await createProject(OWNER, { name: "First", slug: "first" });
  await connectDomain(OWNER, "first", "first.example.com");
  const project = await createProject(OWNER, { name: "Cake", slug: "cake" });

  const answer = await connectDomainTool(OWNER, project.slug, "shop.example.com");
  expect(answer.isError).toBe(false);
  expect(answer.text).not.toContain("plan");
  expect((await getDomainForProject(project.id))?.status).toBe("pending");
});

test("a check on a domain that points at us makes it live", async () => {
  mockVerify(true);
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");

  const answer = await verifyDomainTool(OWNER, project.slug);
  expect(answer.isError).toBe(false);
  expect(answer.text).toContain("active");
  expect(answer.text).toContain("secure connection");
  expect((await getDomainForProject(project.id))?.status).toBe("active");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain(
    "shop.example.com — active",
  );
});

test("a check on a domain that does not point at us leaves it waiting, with the record to set", async () => {
  mockVerify(false);
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");

  const answer = await verifyDomainTool(OWNER, project.slug);
  expect(answer.isError).toBe(false);
  expect(answer.text).toContain("does not point at us yet");
  expect(answer.text).toContain("203.0.113.10");
  expect((await getDomainForProject(project.id))?.status).toBe("pending");
});

test("a second check inside the window is refused without touching the domain", async () => {
  mockVerify(false);
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");

  await verifyDomainTool(OWNER, project.slug);
  // The domain would go live now if the check ran — it must not run.
  mockVerify(true);
  const refused = await verifyDomainTool(OWNER, project.slug);
  expect(refused.isError).toBe(true);
  // The window is quoted from configuration, not assumed (this suite sets 60s).
  expect(refused.text).toContain("less than 60 seconds ago");
  expect(refused.text).toContain("does not count as a check that failed");
  expect((await getDomainForProject(project.id))?.status).toBe("pending");
});

test("a check refused by the project's window leaves the account's budget alone", async () => {
  mockVerify(true);
  const project = await ownProject();
  const other = await createProject(OWNER, { name: "Mint", slug: "mint" });
  await connectDomain(OWNER, project.slug, "shop.example.com");
  await connectDomain(OWNER, other.slug, "cafe.example.com");

  // One check spends one slot of each budget; the next ones on the same project are
  // refused by its window — and must not spend the account's ten on the way out.
  expect((await verifyDomainTool(OWNER, project.slug)).isError).toBe(false);
  for (let i = 0; i < 9; i += 1) {
    expect((await verifyDomainTool(OWNER, project.slug)).text).toContain("did not run");
  }
  // The owner's other project still gets its check: an agent retrying on the sentence
  // it was handed cannot lock the rest of the account out.
  const elsewhere = await verifyDomainTool(OWNER, other.slug);
  expect(elsewhere.isError).toBe(false);
  expect((await getDomainForProject(other.id))?.status).toBe("active");
});

test("a domain that went live elsewhere first is refused at the check and stays waiting", async () => {
  mockVerify(true);
  const project = await ownProject();
  const theirs = await createProject(STRANGER, { name: "Mint", slug: "mint" });
  // Both point real DNS at us; the other project verified first.
  await connectDomain(OWNER, project.slug, "shop.example.com");
  await connectDomain(STRANGER, theirs.slug, "shop.example.com");
  await markDomainActive(theirs.id);

  const refused = await verifyDomainTool(OWNER, project.slug);
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("already active on another project");
  expect((await getDomainForProject(project.id))?.status).toBe("pending");
});

test("checking a project with no domain says so instead of failing", async () => {
  const project = await ownProject();
  const answer = await verifyDomainTool(OWNER, project.slug);
  expect(answer.isError).toBe(true);
  expect(answer.text).toContain("no own domain connected");
});

test("the first disconnect changes nothing; the repeat frees the domain for reuse", async () => {
  mockVerify(true);
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");
  await markDomainActive(project.id);

  const warned = await disconnectDomainTool(OWNER, project.slug);
  expect(warned.isError).toBe(true);
  expect(warned.text).toContain("Nothing has changed");
  expect(warned.text).toContain("stops opening on it");
  expect(await getDomainForProject(project.id)).not.toBeNull();

  const done = await disconnectDomainTool(OWNER, project.slug, true);
  expect(done.isError).toBe(false);
  expect(done.text).toContain("cake.pages.example");
  expect(await getDomainForProject(project.id)).toBeNull();

  // Free again straight away — the row is gone, not tombstoned.
  const again = await connectDomainTool(OWNER, project.slug, "shop.example.com");
  expect(again.isError).toBe(false);
  expect((await getDomainForProject(project.id))?.status).toBe("pending");
});
