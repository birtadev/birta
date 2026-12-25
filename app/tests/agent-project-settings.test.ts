// The online connection's tool bodies:
// reading all of a project's settings and changing each of them.
//
// Against pglite with the real queries, because most of what this feature promises is
// about state — a first call that changes NOTHING, a stored branding value, a domain that stays waiting after a refused check. A stub
// would answer whatever the tool asked it for.

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { eq } from "drizzle-orm";

import { MAX_LISTED_EMAILS } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { connectDomain } from "@/lib/domains/repo";
import * as verify from "@/lib/domains/verify";
import { connectDomainTool, disconnectDomainTool, verifyDomainTool } from "@/lib/mcp/domain-tools";
import {
  changeRoleTool,
  projectSettingsTool,
  revokeAccessTool,
  setProjectAccessTool,
  setSiteMarkTool,
  shareProjectTool,
} from "@/lib/mcp/settings-tools";
import { listProjectsTool } from "@/lib/mcp/tools";
import { accessMailSettled } from "@/lib/notifications/access";
import { getSharingConfig } from "@/lib/config";
import { grantAccess } from "@/lib/projects/invites";
import { MAX_CREATE_EMAILS } from "@/lib/projects/access-limits";
import {
  allowCreateEmailsAttempt,
  allowGrantAttempt,
  } from "@/lib/projects/access-rate-limit";
import type { GeneralAccess } from "@/lib/publish/projects-access";
import { createProject, markStorageCleared, setProjectMark, softDeleteProject, type Project } from "@/lib/projects/repo";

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
  // The link password is kept sealed with a key derived from this.
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

const OWNER = "owner";
const MEMBER = "anna";
const STRANGER = "bob";

let db: TestDb;
let saved: Map<string, string | undefined>;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "owner@example.com");
  await seedUser(db, MEMBER, "anna@example.com");
  await seedUser(db, STRANGER, "bob@example.com");
});

afterEach(async () => {
  // A grant fires a message nobody awaits. Let it finish before the
  // database goes, or its reads land in whichever database the next suite installs.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/domains/verify", () => realVerify);
});

/** The project every test works on, owned by OWNER. */
async function ownProject(generalAccess?: GeneralAccess): Promise<Project> {
  return await createProject(OWNER, { name: "Cake", slug: "cake", generalAccess });
}

/** The stored branding value, read past the tools to prove what a call wrote. */
async function storedHideBadge(id: string): Promise<boolean> {
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, id));
  return row?.hideBadge ?? false;
}

// --- reading -------------------------------------------------------------------

test("one read carries every setting, and says the empty ones out loud", async () => {
  const project = await ownProject();
  const answer = await projectSettingsTool(OWNER, project.slug);

  expect(answer.isError).toBe(false);
  // The project as the owner recognises it, and both identities.
  expect(answer.text).toContain('"Cake"');
  expect(answer.text).toContain("cake.pages.example");
  // The branding, the access, the domain and the people — all four, in one answer.
  expect(answer.text).toContain("Branding:");
  expect(answer.text).toContain("Birta");
  // The access a project created without a word about it is in.
  expect(answer.text).toContain("Who opens the site: invited only");
  expect(answer.text).toContain("Own domain: none connected");
  expect(answer.text).toContain("owner@example.com");
  expect(answer.text).toContain("shared with nobody else");
  // Whose agent this is: the owner reading their own project.
  expect(answer.text).toContain("You: owner@example.com");
});

test("a domain waiting to be checked is read with what to set at the registrar", async () => {
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "shop.example.com");

  const answer = await projectSettingsTool(OWNER, project.slug);
  expect(answer.text).toContain("shop.example.com — waiting to be checked");
  // The values are passed through as they are: the owner copies them into a registrar.
  expect(answer.text).toContain("203.0.113.10");
  expect(answer.text).toContain("cake.pages.example");
  expect(answer.text).toContain("verify_domain");
});

test("the branding is read as stored: hidden once the owner hides it", async () => {
  const project = await ownProject();
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("visitors see the line");

  await setProjectMark(project.id, true);
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("Branding: hidden");
});

test("a member reads the settings and is refused every change", async () => {
  // Opened on purpose: a refusal that left the project in the default access would
  // prove nothing about whether the refused call wrote anything. "Edit", because even
  // the highest member role does not reach access.
  const project = await ownProject("link");
  await grantAccess(project, "anna@example.com", "edit");

  const read = await projectSettingsTool(MEMBER, project.slug);
  expect(read.isError).toBe(false);
  expect(read.text).toContain("Own domain: none connected");
  expect(read.text).toContain("the owner's to change");
  // The member's agent learns the member's email, not the owner's.
  expect(read.text).toContain("You: anna@example.com");
  expect(read.text).not.toContain("You: owner@example.com");
  expect(read.text).toContain("Your role here: can edit.");

  for (const change of [
    await setProjectAccessTool(MEMBER, project.slug, { access: "invited" }),
    await shareProjectTool(MEMBER, project.slug, ["bob@example.com"]),
    await changeRoleTool(MEMBER, project.slug, "anna@example.com", "view"),
    await revokeAccessTool(MEMBER, project.slug, "anna@example.com", true),
    await connectDomainTool(MEMBER, project.slug, "shop.example.com"),
    await verifyDomainTool(MEMBER, project.slug),
    await disconnectDomainTool(MEMBER, project.slug, true),
    await setSiteMarkTool(MEMBER, project.slug, false),
  ]) {
    expect(change.isError).toBe(true);
    expect(change.text).toContain("Only the project's owner");
  }
  // Nothing a refusal touched: the access is what it was and nobody was removed.
  const after = await projectSettingsTool(OWNER, project.slug);
  expect(after.text).toContain("Who opens the site: anyone with the link");
  expect(after.text).toContain("anna@example.com) — can edit");
});

test("a project that is not theirs is unreachable for reading and for changing", async () => {
  const project = await ownProject();

  const read = await projectSettingsTool(STRANGER, project.slug);
  expect(read.isError).toBe(true);
  expect(read.text).toContain("No project with the address");
  const change = await setProjectAccessTool(STRANGER, project.slug, { access: "link" });
  expect(change.isError).toBe(true);
  expect(change.text).toContain("No project with the address");
});

// --- branding ------------------------------------------------------------------

// Hiding the branding is open to every owner.
test("any owner hides the branding and shows it again", async () => {
  const project = await ownProject();

  const hidden = await setSiteMarkTool(OWNER, project.slug, false);
  expect(hidden.isError).toBe(false);
  expect(hidden.text).not.toContain("plan");
  expect(await storedHideBadge(project.id)).toBe(true);
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("Branding: hidden");

  expect((await setSiteMarkTool(OWNER, project.slug, true)).isError).toBe(false);
  expect(await storedHideBadge(project.id)).toBe(false);
});

// --- general access ------------------------------------------------------------

test("the general access opens and closes again, and only what the call names changes", async () => {
  const project = await ownProject();

  const opened = await setProjectAccessTool(OWNER, project.slug, { access: "link", linkRole: "comment" });
  expect(opened.isError).toBe(false);
  expect(opened.text).toContain("Who opens the site: anyone with the link");
  expect(opened.text).toContain("can comment");
  expect(opened.text).toContain("Search engines do not index the project address.");
  const read = (await projectSettingsTool(OWNER, project.slug)).text;
  expect(read).toContain("Who opens the site: anyone with the link");
  expect(read).toContain("Password: off.");
  expect(read).toContain("Indexing: off");

  // Indexing alone: the access and the role by link stay as they were.
  const indexed = await setProjectAccessTool(OWNER, project.slug, { indexing: true });
  expect(indexed.text).toContain("Search engines may index the project address.");
  expect(indexed.text).toContain("can comment");

  const closed = await setProjectAccessTool(OWNER, project.slug, { access: "invited" });
  expect(closed.isError).toBe(false);
  expect(closed.text).toContain("Who opens the site: invited only");
});

test("a password the agent passes anyway is refused aloud, and nothing changes", async () => {
  const project = await ownProject();
  const refused = await setProjectAccessTool(OWNER, project.slug, { access: "link", password: "hunter22" });
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("set only by the project's owner");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("Who opens the site: invited only");
});

test("an outside agent cannot switch the password off, and a null password is no password change", async () => {
  const project = await ownProject("link");
  await db
    .update(schema.project)
    .set({ passwordOn: true, passwordCipher: "opaque", passwordStamp: "stamp-1" })
    .where(eq(schema.project.id, project.id));
  const off = await setProjectAccessTool(OWNER, project.slug, { password: false });
  expect(off.isError).toBe(true);
  expect(off.text).toContain("set only by the project's owner");
  // null is what a client sends for an argument it left out: the call goes through as an
  // access change and the password stays as the owner set it.
  const untouched = await setProjectAccessTool(OWNER, project.slug, { access: "link", password: null });
  expect(untouched.isError).toBe(false);
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, project.id));
  expect(row.passwordOn).toBe(true);
  expect(row.passwordStamp).toBe("stamp-1");
});

test("an agent's change of access leaves the owner's password exactly as it was", async () => {
  // The password is the owner's, set in the access window; the agent's
  // answer says it still guards the link and never names its value.
  const project = await ownProject("link");
  await db
    .update(schema.project)
    .set({ passwordOn: true, passwordCipher: "opaque", passwordStamp: "stamp-1" })
    .where(eq(schema.project.id, project.id));

  const changed = await setProjectAccessTool(OWNER, project.slug, { linkRole: "comment", indexing: true });
  expect(changed.isError).toBe(false);
  expect(changed.text).toContain("A password still guards the link");
  // Not indexed while a password guards it, whatever was saved.
  expect(changed.text).toContain("Search engines do not index the project address.");
  const [row] = await db.select().from(schema.project).where(eq(schema.project.id, project.id));
  expect(row.passwordOn).toBe(true);
  expect(row.passwordStamp).toBe("stamp-1");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("Password: on");
});

test("a value outside its set changes nothing", async () => {
  // Opened on purpose, for the same reason as above: the assertion has to be able to
  // tell "unchanged" from "fell back to the default". "Edit" is never a role by link.
  const project = await ownProject("link");
  for (const fields of [{ access: "public" }, { linkRole: "edit" }]) {
    const refused = await setProjectAccessTool(OWNER, project.slug, fields);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Nothing was changed");
  }
  const read = (await projectSettingsTool(OWNER, project.slug)).text;
  expect(read).toContain("Who opens the site: anyone with the link");
  expect(read).toContain("can view");
});

// --- roles -----------------------------------------------------------------------

test("the role of a member and of an invitation is changed by email", async () => {
  const project = await ownProject();
  await grantAccess(project, "anna@example.com", "view");
  await grantAccess(project, "nobody@example.com", "view");

  const member = await changeRoleTool(OWNER, project.slug, "ANNA@example.com", "comment");
  expect(member.isError).toBe(false);
  expect(member.text).toContain("now can comment");
  const invite = await changeRoleTool(OWNER, project.slug, "nobody@example.com", "edit");
  expect(invite.isError).toBe(false);
  expect(invite.text).toContain("The invitation of nobody@example.com");

  const read = (await projectSettingsTool(OWNER, project.slug)).text;
  expect(read).toContain("anna@example.com) — can comment");
  expect(read).toContain("nobody@example.com — can edit");
});

test("a role change is refused for the owner, for nobody, and for a role outside the three", async () => {
  const project = await ownProject();
  await grantAccess(project, "anna@example.com", "view");

  const owner = await changeRoleTool(OWNER, project.slug, "owner@example.com", "view");
  expect(owner.isError).toBe(true);
  expect(owner.text).toContain("cannot be taken off their own");
  const nobody = await changeRoleTool(OWNER, project.slug, "ghost@example.com", "view");
  expect(nobody.isError).toBe(true);
  expect(nobody.text).toContain("Nobody with the email ghost@example.com");
  const badRole = await changeRoleTool(OWNER, project.slug, "anna@example.com", "owner");
  expect(badRole.isError).toBe(true);
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("anna@example.com) — can view");
});

// --- sharing -------------------------------------------------------------------

test("sharing names every address, and one nobody uses becomes an invitation", async () => {
  const project = await ownProject();
  await grantAccess(project, "anna@example.com");

  const answer = await shareProjectTool(OWNER, project.slug, [
    "bob@example.com",
    "nobody@example.com",
    "owner@example.com",
    "anna@example.com",
  ]);

  expect(answer.isError).toBe(false);
  expect(answer.text).toContain("bob@example.com — now can edit");
  expect(answer.text).toContain("nobody@example.com — no account uses this email yet");
  expect(answer.text).toContain("owner@example.com — this is the owner's own email");
  expect(answer.text).toContain("anna@example.com — already has access");
  // The one with an account got in, the one without is an invitation,
  // and nobody twice.
  const rows = await db.select().from(schema.projectAccess);
  expect(rows).toHaveLength(2);
  expect(await db.select().from(schema.projectInvite)).toHaveLength(1);
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("Invited, no account yet");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain("bob@example.com");
  // And the project is now in that person's own agent's list of projects.
  expect((await listProjectsTool(STRANGER)).text).toContain("cake");
});

test("a list where everyone already has access is not reported as a failure", async () => {
  const project = await ownProject();
  await grantAccess(project, "anna@example.com");
  await grantAccess(project, "bob@example.com");

  // "Make sure anna and bob still have access" is a legitimate ask, and the answer to it
  // is that they do — not "nobody was added", which an agent would relay as a failure.
  const answer = await shareProjectTool(OWNER, project.slug, [
    "anna@example.com",
    "bob@example.com",
  ]);
  expect(answer.isError).toBe(false);
  expect(answer.text).toContain("anna@example.com — already has access");
  expect(answer.text).toContain("bob@example.com — already has access");
  // And the way to what they may have meant instead: a different role.
  expect(answer.text).toContain("change_role");

  // An email nobody uses is not a failure either: it is an invitation.
  const nobody = await shareProjectTool(OWNER, project.slug, ["nobody@example.com"]);
  expect(nobody.isError).toBe(false);
  expect(nobody.text).toContain("no account uses this email yet");
});

test("an address named twice is one person, and the answer says so", async () => {
  const project = await ownProject();

  const answer = await shareProjectTool(OWNER, project.slug, [
    "anna@example.com",
    "ANNA@example.com",
  ]);
  expect(answer.isError).toBe(false);
  // One grant, and the folded spelling is named rather than silently missing from a
  // line-per-address answer.
  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);
  expect(answer.text).toContain("ANNA@example.com — the same address as one above");
});

test("an empty list of addresses is a refusal, not a silent success", async () => {
  const project = await ownProject();
  const refused = await shareProjectTool(OWNER, project.slug, []);
  expect(refused.isError).toBe(true);
  expect(await db.select().from(schema.projectAccess)).toHaveLength(0);
});

test("a sharing allowance smaller than one full list is refused at startup", () => {
  // Spent per address, so a smaller allowance would make a full list unshareable while
  // the answer told the owner to try again in a moment, for ever.
  const saved = applyEnv({ ...ENV, ACCESS_SHARE_MAX: String(MAX_LISTED_EMAILS - 1) });
  try {
    expect(() => getSharingConfig()).toThrow();
  } finally {
    restoreEnv(saved);
  }
});

test("the cap on a list of addresses is the same number on both sides", () => {
  // The panel's own field cannot import the shared package (it would pull the publish
  // pipeline into the browser bundle), so the number exists twice — pinned here.
  expect(MAX_CREATE_EMAILS).toBe(MAX_LISTED_EMAILS);
});

test("sharing's own budget is spent per address and refuses the call after it", async () => {
  const project = await ownProject();
  // ACCESS_SHARE_MAX is 40 in this suite: two full lists, and the third address after
  // them is refused. The budget is what keeps the per-address answer — which tells an
  // email with an account apart from one without — from being run down a long list.
  const list = (from: number): string[] =>
    Array.from({ length: MAX_LISTED_EMAILS }, (_, i) => `p${from + i}@example.com`);
  expect((await shareProjectTool(OWNER, project.slug, list(0))).isError).toBe(false);
  expect((await shareProjectTool(OWNER, project.slug, list(100))).isError).toBe(false);

  const refused = await shareProjectTool(OWNER, project.slug, ["late@example.com"]);
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain("Too many addresses asked about just now");
  expect(refused.text).toContain("Nothing was given");
});

test("a list over the cap is refused whole, with nobody added", async () => {
  const project = await ownProject();

  const tooMany = await shareProjectTool(
    OWNER,
    project.slug,
    Array.from({ length: MAX_LISTED_EMAILS + 1 }, (_, i) => `p${i}@example.com`),
  );
  expect(tooMany.isError).toBe(true);
  expect(tooMany.text).toContain(`at most ${MAX_LISTED_EMAILS} emails`);

  expect(await db.select().from(schema.projectAccess)).toHaveLength(0);
});

test("a list of addresses does not spend the panel field's budget for sharing", async () => {
  const project = await ownProject();
  // A list the size of the cap, all of them unknown accounts: what is asserted is the
  // budget it spends, not who got in.
  const many = Array.from({ length: MAX_CREATE_EMAILS }, (_, i) => `p${i}@example.com`);
  const listed = await shareProjectTool(OWNER, project.slug, many);
  expect(listed.isError).toBe(false);

  // The panel's own field names one address at a time out of its own allowance, and a
  // full-size list must leave it usable — otherwise one call locks the owner out of
  // the very block that shows who has access.
  const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX, ACCESS_CREATE_MAX } = getSharingConfig();
  expect(await allowGrantAttempt(OWNER, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX)).toBe(true);
  // And a creation's allowance is not sharing's either: a creation is bounded by the
  // account's projects, while sharing one project is bounded only by its own budget.
  expect(
    await allowCreateEmailsAttempt(OWNER, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_CREATE_MAX, many.length),
  ).toBe(true);
});

test("the first revoke changes nothing; the repeat with the confirmation takes it away", async () => {
  const project = await ownProject();
  await grantAccess(project, "anna@example.com");

  const warned = await revokeAccessTool(OWNER, project.slug, "anna@example.com");
  expect(warned.isError).toBe(true);
  expect(warned.text).toContain("Nothing has changed");
  // What the owner has to be told before it happens, and how to go ahead.
  expect(warned.text).toContain("disappears from their panel");
  expect(warned.text).toContain("confirm: true");
  const [live] = await db.select().from(schema.projectAccess);
  expect(live?.revokedAt).toBeNull();

  const done = await revokeAccessTool(OWNER, project.slug, "anna@example.com", true);
  expect(done.isError).toBe(false);
  expect(done.text).toContain("no longer reaches");
  const [gone] = await db.select().from(schema.projectAccess);
  expect(gone?.revokedAt).not.toBeNull();
  // Gone from their own agent's list of projects, and from the owner's people.
  expect((await listProjectsTool(MEMBER)).text).toContain("No projects yet");
  expect(done.text).toContain("stays part of the project");
  expect((await projectSettingsTool(OWNER, project.slug)).text).toContain(
    "shared with nobody else",
  );
});

test("an owner and an email with no access are told so on the first call, not warned", async () => {
  const project = await ownProject();

  // Both without a confirmation: warning somebody about consequences that would never
  // happen, and then refusing the call they agreed to, is the wrong order.
  const owner = await revokeAccessTool(OWNER, project.slug, "owner@example.com");
  expect(owner.isError).toBe(true);
  expect(owner.text).toContain("cannot be taken off their own");
  expect(owner.text).not.toContain("confirm: true");

  const unknown = await revokeAccessTool(OWNER, project.slug, "nobody@example.com");
  expect(unknown.isError).toBe(true);
  expect(unknown.text).toContain("nobody@example.com");
  expect(unknown.text).not.toContain("confirm: true");
});

test("the panel's own agent sets, replaces and removes the password; the answer never names it", async () => {
  // The person asking sits in the panel, so its agent
  // sets the password for them. Outside agents keep the refusal above.
  const project = await ownProject("link");
  const set = await setProjectAccessTool(OWNER, project.slug, { password: "maple-river-stone" }, true);
  expect(set.isError).toBe(false);
  expect(set.text).toContain("A password guards the link");
  expect(set.text).not.toContain("maple-river-stone");
  const [guarded] = await db.select().from(schema.project).where(eq(schema.project.id, project.id));
  expect(guarded.passwordOn).toBe(true);

  const short = await setProjectAccessTool(OWNER, project.slug, { access: "invited", password: "abc" }, true);
  expect(short.isError).toBe(true);
  // A bad password changes nothing else of the call either.
  expect((await projectSettingsTool(OWNER, project.slug)).text).not.toContain("invited only");

  const off = await setProjectAccessTool(OWNER, project.slug, { password: false }, true);
  expect(off.isError).toBe(false);
  const [open] = await db.select().from(schema.project).where(eq(schema.project.id, project.id));
  expect(open.passwordOn).toBe(false);
});

test("a password set while only invited people open the site says it waits for the link", async () => {
  const project = await ownProject();
  const set = await setProjectAccessTool(OWNER, project.slug, { password: "maple-river-stone" }, true);
  expect(set.isError).toBe(false);
  expect(set.text).toContain("starts to guard the site once access is");
});

test("a deleted project is named as deleted, in the list and when its address is used", async () => {
  // A project deleted in the panel mid-conversation read as "no such
  // project", and the agent rebuilt it from nothing without a word.
  const project = await ownProject();
  await softDeleteProject(project.id);

  const listed = await listProjectsTool(OWNER);
  expect(listed.isError).toBe(false);
  expect(listed.text).toContain("Deleted projects");
  expect(listed.text).toContain("Cake — was at cake, deleted");

  const asked = await projectSettingsTool(OWNER, "cake");
  expect(asked.isError).toBe(true);
  expect(asked.text).toContain("was deleted from the panel");
  // Somebody else's deleted project stays "no such project": nothing to probe.
  expect((await projectSettingsTool(STRANGER, "cake")).text).not.toContain("deleted");
});

test("a check that misses says which addresses the domain answered with", async () => {
  mock.module("@/lib/domains/verify", () => ({
    checkDomainRecords: () => Promise.resolve({ verified: false, seen: ["198.51.100.1"] }),
  }));
  const project = await ownProject();
  await connectDomain(OWNER, project.slug, "cake.example");
  const checked = await verifyDomainTool(OWNER, project.slug);
  expect(checked.isError).toBe(false);
  expect(checked.text).toContain("The check saw it answering with: 198.51.100.1");
});

test("a deleted project whose address was taken again is not listed as deleted", async () => {
  const project = await ownProject();
  await softDeleteProject(project.id);
  // The address goes back to its owner once the deleted project's files are gone.
  await markStorageCleared(project.id);
  await createProject(OWNER, { name: "Cake again", slug: "cake" });
  const listed = await listProjectsTool(OWNER);
  expect(listed.text).toContain("Cake again");
  expect(listed.text).not.toContain("Deleted projects");
});
