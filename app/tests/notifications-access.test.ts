// The invitation email no
// window holds back, to an account and to an email with none, and the silence around
// taking access away.
//
// Sent from the single place a grant happens (lib/projects/invites.ts), so the panel's
// access block, the menu's access window, the agent and a project created with a list
// of colleagues are all covered by the same assertions.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { accessMailSettled, inviterSignature, sendAccessRequest, sendInvite } from "@/lib/notifications/access";
import { revokeAccess } from "@/lib/projects/access";
import { grantAccess, grantAccessBatch } from "@/lib/projects/invites";
import { createProject } from "@/lib/projects/repo";

import { captureMail, type MailCapture } from "./helpers/mail";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ANNA = "anna@example.com";
const BOB = "bob@example.com";
const STRANGER = "stranger@example.com";

let db: TestDb;
let mail: MailCapture;
let project: Awaited<ReturnType<typeof createProject>>;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  mail = captureMail();
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "anna", ANNA);
  await seedUser(db, "bob", BOB);
  project = await createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
});

afterEach(async () => {
  // Nothing detached may outlive this file's database — see the chain in access.ts.
  await accessMailSettled();
  mail.restore();
  setTestDb(undefined);
  await closeTestDb(db);
});

/** Tell Bob something, so "nothing arrived for Anna" is observed after a send, not raced. */
async function sendSomethingAfter(): Promise<void> {
  await sendInvite(project, { email: BOB, role: "view", userId: "bob" });
}

test("the person invited is told at once, by whom, with what role and where to go", async () => {
  expect((await grantAccess(project, ANNA, "comment")).kind).toBe("granted");
  await accessMailSettled();

  const message = mail.to(ANNA)[0];
  if (message === undefined) throw new Error("expected a message to the new member");
  // Who gave it — only an owner can, so the owner IS the inviter.
  expect(message.subject).toContain("owner");
  expect(message.subject).toContain("Pâtisserie Maria");
  // The email leads to the project's address, where the site is read and commented
  // on, and names the role it gives.
  expect(message.text).toContain("https://cake-shop.pages.example/");
  expect(message.text).toContain("Can comment");
  // Nobody else hears about it: this is news to the person let in, not an announcement.
  expect(mail.sent).toHaveLength(1);
});

test("an email with no account is invited all the same, and told to sign in with it", async () => {
  expect((await grantAccess(project, STRANGER)).kind).toBe("invited");
  await accessMailSettled();

  const message = mail.to(STRANGER)[0];
  if (message === undefined) throw new Error("expected an invitation to the bare email");
  expect(message.text).toContain("https://cake-shop.pages.example/");
  // The role waits for the first sign-in with this email.
  expect(message.text).toContain("the role starts the first time you do");
});

test("everyone named at once is told, and nobody twice", async () => {
  const lines = await grantAccessBatch(project, [
    { email: ANNA, role: "edit" },
    { email: BOB, role: "view" },
    { email: STRANGER, role: "comment" },
  ]);
  expect(lines).toEqual([
    { email: ANNA, role: "edit", how: "member" },
    { email: BOB, role: "view", how: "member" },
    { email: STRANGER, role: "comment", how: "invite" },
  ]);
  await accessMailSettled();

  expect(mail.to(ANNA)).toHaveLength(1);
  expect(mail.to(BOB)).toHaveLength(1);
  // An email with no account gets its invitation too.
  expect(mail.to(STRANGER)).toHaveLength(1);
});

test("inviting somebody who already has access says nothing to them again", async () => {
  await grantAccess(project, ANNA);
  await accessMailSettled();
  mail.sent.length = 0;

  expect((await grantAccess(project, ANNA)).kind).toBe("already-granted");
  await sendSomethingAfter();
  expect(mail.to(ANNA)).toHaveLength(0);
  expect(mail.to(BOB)).toHaveLength(1);
});

test("inviting an email already invited says nothing to it again", async () => {
  await grantAccess(project, STRANGER);
  await accessMailSettled();
  mail.sent.length = 0;

  expect((await grantAccess(project, STRANGER)).kind).toBe("already-invited");
  await sendSomethingAfter();
  expect(mail.to(STRANGER)).toHaveLength(0);
});

test("access given back after a revocation is news again", async () => {
  await grantAccess(project, ANNA);
  await accessMailSettled();
  expect(await revokeAccess(project.id, "anna")).toBe(true);
  mail.sent.length = 0;

  expect((await grantAccess(project, ANNA)).kind).toBe("granted");
  await accessMailSettled();
  // She lost the project and has it back — the same thing the first message said.
  expect(mail.to(ANNA)).toHaveLength(1);
});

test("taking access away is silent", async () => {
  await grantAccess(project, ANNA);
  await accessMailSettled();
  mail.sent.length = 0;

  expect(await revokeAccess(project.id, "anna")).toBe(true);
  await sendSomethingAfter();
  expect(mail.to(ANNA)).toHaveLength(0);
  expect(mail.to(BOB)).toHaveLength(1);
});

test("the owner's own email is not an invitation, and says nothing", async () => {
  expect((await grantAccess(project, "owner@example.com")).kind).toBe("own-project");
  await sendSomethingAfter();
  expect(mail.to("owner@example.com")).toHaveLength(0);
});

// The chain is what keeps a hundred colleagues from being told all at once, so it must
// also be the thing that cannot get stuck: one unreachable address costs its own
// message and nothing else — and the invitation itself stands.
test("a message that fails does not stop the ones behind it, nor undo the grant", async () => {
  mail.restore();
  mail = captureMail({ failFor: ANNA });

  const lines = await grantAccessBatch(project, [
    { email: ANNA, role: "edit" },
    { email: BOB, role: "edit" },
  ]);
  await accessMailSettled();

  expect(lines.map((line) => line.how)).toEqual(["member", "member"]);
  expect(mail.to(ANNA)).toHaveLength(0);
  expect(mail.to(BOB)).toHaveLength(1);
});

test("the owner's request email has two actions, each to the request in the access block", async () => {
  await sendAccessRequest(project, "req-1", "anna", "view", "comment");
  const message = mail.to("owner@example.com")[0];
  if (message === undefined) throw new Error("expected an email to the owner");
  expect(message.subject).toContain(ANNA);
  const settings = "/projects/cake-shop/settings";
  expect(message.text).toContain(`Grant access: `);
  expect(message.text).toContain(`${settings}?request=req-1#access`);
  expect(message.text).toContain(`Decline: `);
  expect(message.text).toContain(`${settings}?request=req-1&decline=1#access`);
  expect(message.html).toContain("Grant access");
  expect(message.html).toContain("decline=1");
});

test("the invitation is signed with the inviter's real address beside the name", async () => {
  // A display name is whatever the account typed; the address is what the reader can check.
  await db.update(schema.user).set({ name: "Support team" }).where(eq(schema.user.id, "owner"));
  expect((await grantAccess(project, STRANGER)).kind).toBe("invited");
  await accessMailSettled();

  const message = mail.to(STRANGER)[0];
  if (message === undefined) throw new Error("expected an invitation");
  expect(message.subject).toContain("Support team (owner@example.com)");
  expect(message.text).toContain("Support team (owner@example.com)");
});

test("an inviter with no name is signed by the address alone, not twice", () => {
  expect(inviterSignature("", "a@example.com")).toBe("a@example.com");
  expect(inviterSignature(null, "a@example.com")).toBe("a@example.com");
  expect(inviterSignature("Anna", "a@example.com")).toBe("Anna (a@example.com)");
});
