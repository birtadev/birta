// The access boundary itself: who reaches a project and with which
// role, what giving and taking access does, and what a former member is told. Runs against
// a real migrated pglite DB, so the unique (project, person) index and the tombstone
// are exercised rather than described.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { accessMailSettled } from "@/lib/notifications/access";
import * as schema from "@/lib/db/schema";
import {
  accessRevoked,
  findAccessibleProjectByName,
  isShared,
  listInvites,
  listMembers,
  projectForUser,
  projectPeople,
  revokeAccess,
  roleInProject,
} from "@/lib/projects/access";
import { grantAccess } from "@/lib/projects/invites";
import { createProject, listProjects, softDeleteProject } from "@/lib/projects/repo";
import { noSuchProjectText } from "@/lib/projects/refusals";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

let db: TestDb;
let savedDomain: string | undefined;

beforeEach(async () => {
  db = await makeTestDb();
  savedDomain = process.env.SITE_BASE_DOMAIN;
  process.env.SITE_BASE_DOMAIN = "pages.example";
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", "anna@example.com");
  await seedUser(db, "bob", "bob@example.com");
});

afterEach(async () => {
  // Granting access fires a message nobody awaits. Let it finish before the
  // database goes: otherwise its reads land in whichever database the NEXT suite
  // installs.
  await accessMailSettled();
  setTestDb(undefined);
  await closeTestDb(db);
  if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
  else process.env.SITE_BASE_DOMAIN = savedDomain;
});

/** The owner's project every test starts from. */
async function cakeShop(): Promise<Awaited<ReturnType<typeof createProject>>> {
  return createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
}

test("access given by email makes the project reachable and lists the person", async () => {
  const project = await cakeShop();
  const outcome = await grantAccess(project, "anna@example.com");
  expect(outcome.kind).toBe("granted");
  if (outcome.kind === "granted") expect(outcome.member.email).toBe("anna@example.com");

  // "Edit" is the role an invitation carries when the owner picked none.
  expect((await projectForUser("anna", "cake-shop"))?.role).toBe("edit");
  expect((await projectForUser("owner", "cake-shop"))?.role).toBe("owner");
  // Nobody else is let in by it.
  expect(await projectForUser("bob", "cake-shop")).toBeNull();

  expect((await listMembers(project.id)).map((m) => m.email)).toEqual(["anna@example.com"]);
  expect(await isShared(project.id)).toBe(true);
});

test("the email is matched case-insensitively — the owner types what they read", async () => {
  const project = await cakeShop();
  expect((await grantAccess(project, "  ANNA@Example.com ", "view")).kind).toBe("granted");
  expect((await projectForUser("anna", "cake-shop"))?.role).toBe("view");
});

test("an email with no account becomes an invitation with its role, reaching nothing yet", async () => {
  // The invitation is accepted and listed; the role starts at sign-in.
  const project = await cakeShop();
  const outcome = await grantAccess(project, "Nobody@Example.com", "comment");
  expect(outcome.kind).toBe("invited");
  expect(await db.select().from(schema.projectAccess)).toHaveLength(0);
  expect((await listInvites(project.id)).map((i) => `${i.email}:${i.role}`)).toEqual(["nobody@example.com:comment"]);
  expect(await isShared(project.id)).toBe(false);

  // A second invitation of the same email is refused without a duplicate.
  expect((await grantAccess(project, "nobody@example.com")).kind).toBe("already-invited");
  expect(await listInvites(project.id)).toHaveLength(1);
});

test("the owner's own email and an already-shared person are refused without a duplicate", async () => {
  const project = await cakeShop();
  expect((await grantAccess(project, "owner@example.com")).kind).toBe("own-project");

  expect((await grantAccess(project, "anna@example.com")).kind).toBe("granted");
  expect((await grantAccess(project, "anna@example.com")).kind).toBe("already-granted");
  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);
  expect(await listMembers(project.id)).toHaveLength(1);
});

test("a shared project stands in the member's own list of sites, marked and owned", async () => {
  const project = await cakeShop();
  await createProject("anna", { name: "My own site", slug: "annas-site" });
  await grantAccess(project, "anna@example.com");

  const list = await listProjects("anna");
  expect(list.map((p) => p.slug).sort()).toEqual(["annas-site", "cake-shop"]);

  const shared = list.find((p) => p.slug === "cake-shop");
  expect(shared?.shared).toBe(true);
  expect(shared?.ownerEmail).toBe("owner@example.com");
  // The role rides along, for the mark and for what the panel shows.
  expect(shared?.role).toBe("edit");
  // Their own project says nothing about sharing.
  const own = list.find((p) => p.slug === "annas-site");
  expect(own?.shared).toBe(false);
  expect(own?.ownerEmail).toBeNull();
  expect(own?.role).toBe("owner");

  // The owner's own list is unchanged by having shared it.
  const ownerList = await listProjects("owner");
  expect(ownerList).toHaveLength(1);
  expect(ownerList[0].shared).toBe(false);
});

test("revoking takes the project out of the member's reach and says so, once", async () => {
  const project = await cakeShop();
  await grantAccess(project, "anna@example.com");

  expect(await revokeAccess(project.id, "anna")).toBe(true);
  expect(await projectForUser("anna", "cake-shop")).toBeNull();
  expect(await listProjects("anna")).toHaveLength(0);
  expect(await listMembers(project.id)).toHaveLength(0);
  expect(await isShared(project.id)).toBe(false);

  // The tombstone is what lets the refusal say what actually happened…
  expect(await accessRevoked("anna", "cake-shop")).toBe(true);
  const refusal = await noSuchProjectText("anna", "cake-shop");
  expect(refusal).toContain("no longer have access");
  // …and a stranger still gets the non-probing answer instead.
  expect(await accessRevoked("bob", "cake-shop")).toBe(false);
  expect(await noSuchProjectText("bob", "cake-shop")).toContain("No project with the address");

  // Nothing left to take a second time.
  expect(await revokeAccess(project.id, "anna")).toBe(false);
});

test("giving access again revives the same row rather than adding a second", async () => {
  const project = await cakeShop();
  await grantAccess(project, "anna@example.com");
  await revokeAccess(project.id, "anna");

  expect((await grantAccess(project, "anna@example.com", "comment")).kind).toBe("granted");
  // The revived row carries the role of the new grant, not the one it had before.
  expect((await projectForUser("anna", "cake-shop"))?.role).toBe("comment");
  expect(await accessRevoked("anna", "cake-shop")).toBe(false);
  expect(await db.select().from(schema.projectAccess)).toHaveLength(1);
});

test("deleting the project takes it away from its members too", async () => {
  const project = await cakeShop();
  await grantAccess(project, "anna@example.com");
  await softDeleteProject(project.id);

  expect(await projectForUser("anna", "cake-shop")).toBeNull();
  expect(await projectForUser("owner", "cake-shop")).toBeNull();
  expect(await listProjects("anna")).toHaveLength(0);
  // A deleted project is not "access revoked": it is gone for everyone, and the
  // refusal must not suggest asking its owner to share it again.
  expect(await accessRevoked("anna", "cake-shop")).toBe(false);
});

test("roleInProject answers for an already-resolved row: owner, the member's role, nobody else", async () => {
  const project = await cakeShop();
  await grantAccess(project, "anna@example.com", "view");

  expect(await roleInProject("owner", project)).toBe("owner");
  expect(await roleInProject("anna", project)).toBe("view");
  expect(await roleInProject("bob", project)).toBeNull();

  await revokeAccess(project.id, "anna");
  expect(await roleInProject("anna", project)).toBeNull();
});

test("projectPeople names the owner and everyone the project is shared with", async () => {
  const project = await cakeShop();
  await grantAccess(project, "anna@example.com");
  await grantAccess(project, "bob@example.com");

  const people = await projectPeople(project);
  expect(people.owner.email).toBe("owner@example.com");
  expect(people.members.map((m) => m.email)).toEqual(["anna@example.com", "bob@example.com"]);
});

test("a name resolves to its address for the owner and for a member, never for a stranger", async () => {
  // The hint given when an address was expected and a name arrived. It
  // only ever names a project the caller can already see.
  const project = await cakeShop();
  expect((await findAccessibleProjectByName("owner", "pâtisserie MARIA"))?.slug).toBe("cake-shop");
  expect(await findAccessibleProjectByName("anna", "Pâtisserie Maria")).toBeNull();

  await grantAccess(project, "anna@example.com");
  expect((await findAccessibleProjectByName("anna", "Pâtisserie Maria"))?.slug).toBe("cake-shop");
  expect(await findAccessibleProjectByName("bob", "Pâtisserie Maria")).toBeNull();

  await softDeleteProject(project.id);
  expect(await findAccessibleProjectByName("owner", "Pâtisserie Maria")).toBeNull();
});

test("a name two reachable projects share resolves to the caller's own", async () => {
  // The name index is per owner, so a member can reach two projects called the same
  // thing. The hint names an address the agent then publishes to, so the answer has to
  // be theirs rather than whichever row came back first.
  const theirs = await cakeShop();
  await grantAccess(theirs, "anna@example.com");
  const mine = await createProject("anna", { name: "Pâtisserie Maria", slug: "annas-cakes" });

  expect((await findAccessibleProjectByName("anna", "Pâtisserie Maria"))?.id).toBe(mine.id);
  // The owner of the shared one still gets their own, which is the only one they reach.
  expect((await findAccessibleProjectByName("owner", "Pâtisserie Maria"))?.id).toBe(theirs.id);
});
