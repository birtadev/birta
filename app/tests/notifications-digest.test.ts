// The digests: what leaves as mail once a window closes, who gets it, and
// what each of them is shown.
//
// The mail path is not mocked — the stack is pointed at the real provider with only
// its network replaced (tests/helpers/mail.ts) — so the rendering, the provider and
// the retry policy are all exercised and the assertions are on the bytes that would
// have gone out.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import type { LeadEntry } from "@/lib/publish";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { declareForm } from "@/lib/leads/forms";
import { insertLead } from "@/lib/leads/lead-repo";
import { DIGEST_BATCH_MAX, enqueueLead, enqueueRemark } from "@/lib/notifications/queue";
import { sweepDigests } from "@/lib/notifications/sweep";
import { revokeAccess } from "@/lib/projects/access";
import { createDraft, createProject, setActivePublication, softDeleteProject } from "@/lib/projects/repo";

import { recordVersion } from "./helpers/versions";
import type { StyleValue } from "@/lib/review/change";
import { listThreads } from "@/lib/review/repo";
import { addMessage, createThread, editMessage } from "@/lib/review/writes";

import { makeEnvHelpers } from "./helpers/env";
import { captureMail, type MailCapture } from "./helpers/mail";
import { account, guest } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const OWNER = "owner@example.com";
const ANNA = "anna@example.com";
const WINDOW = 900;
const MANY_LEADS_THIS_MONTH = 10;

// The digest timings plus the form ceilings a declared form is checked against.
const SUITE_ENV: Record<string, string> = {
  NOTIFICATION_WINDOW_SECONDS: String(WINDOW),
  NOTIFICATION_SWEEP_SECONDS: "0",
  LEAD_FORM_MAX_PER_PROJECT: "5",
  LEAD_FORM_MAX_FIELDS: "20",
  LEAD_FORM_MAX_KEY_LENGTH: "64",
  LEAD_FORM_MAX_LABEL_LENGTH: "120",
  LEAD_FORM_MAX_OPTIONS: "30",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(SUITE_ENV));

const FIELDS: LeadEntry[] = [
  { key: "name", type: "short_text", label: "Name", value: "Anna" },
  { key: "agree", type: "consent", label: "Consent", value: true },
];
const HOST = "cake-shop.pages.example";

let db: TestDb;
let savedEnv: Map<string, string | undefined>;
let mail: MailCapture;
let project: Awaited<ReturnType<typeof createProject>>;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  savedEnv = applyEnv(SUITE_ENV);
  mail = captureMail();
  await seedUser(db, "owner", OWNER);
  await seedUser(db, "anna", ANNA);
  project = await createProject("owner", { name: "Pâtisserie Maria", slug: "cake-shop" });
});

afterEach(async () => {
  mail.restore();
  restoreEnv(savedEnv);
  setTestDb(undefined);
  await closeTestDb(db);
});

/**
 * Share the project by writing the grant row directly.
 *
 * Deliberately not through the grant function: that one also sends its own message,
 * off the caller's path, and a test about digests would then be racing it. What a
 * grant sends is asserted in notifications-access.test.ts, where it is the subject.
 */
async function share(userId: string, role: "edit" | "comment" | "view" = "edit"): Promise<void> {
  await db.insert(schema.projectAccess).values({
    id: `access-${userId}`,
    projectId: project.id,
    userId,
    role,
  });
}

/** Store a lead and queue it, the way intake does. */
async function arrive(formKey = "order", fields: LeadEntry[] = FIELDS): Promise<string> {
  const row = await insertLead(project.id, formKey, fields, HOST);
  await enqueueLead(project.id, row.id);
  return row.id;
}

/** One lead deep into the month's count, queued like any other. */
async function arriveLateInMonth(): Promise<string> {
  const row = await insertLead(project.id, "order", FIELDS, HOST);
  await db
    .update(schema.lead)
    .set({ monthPosition: MANY_LEADS_THIS_MONTH + 1 })
    .where(eq(schema.lead.id, row.id));
  await enqueueLead(project.id, row.id);
  return row.id;
}

/** A published version to hang remarks on. */
async function version(): Promise<Awaited<ReturnType<typeof recordVersion>>> {
  return recordVersion(project.id, "First cut", "", "owner", 1024);
}

/** Where a write on a version lands. */
function scope(on: { id: string; version: number }): Parameters<typeof createThread>[0] {
  return { projectId: project.id, publicationId: on.id, version: on.version };
}

/** Write a remark on a version and queue it, the way the widget does. */
async function remark(
  on: { id: string; version: number },
  author: Parameters<typeof createThread>[1],
  body: string,
  change: Parameters<typeof createThread>[2]["change"] = null,
): Promise<void> {
  const thread = await createThread(scope(on), author, {
    page: "/",
    selector: "body > h1",
    label: "Heading",
    body,
    change,
  });
  for (const message of thread.messages) await enqueueRemark(project.id, message.id);
}

// A budget no test can run out of: what a pass does when it DOES run out is asserted
// in notifications-window.test.ts, where the queue is the subject.
const AMPLE_BUDGET_MS = 60_000;

/** Age the queue past the window and run one pass. */
async function closeWindows(): Promise<number> {
  await db.execute(
    `update notification_pending set created_at = created_at - interval '${WINDOW + 1} seconds'`,
  );
  return sweepDigests(AMPLE_BUDGET_MS);
}

// --- leads ------------------------------------------------------------------------

test("a closed leads window mails everyone with access one message", async () => {
  await share("anna");
  const first = await arrive();
  await arrive();

  expect(await closeWindows()).toBe(1);
  expect(mail.to(OWNER)).toHaveLength(1);
  expect(mail.to(ANNA)).toHaveLength(1);

  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("unreachable");
  // The project by its NAME, both leads of the window, everything the visitor left,
  // and the way to the lead in the panel.
  expect(message.subject).toContain("Pâtisserie Maria");
  expect(message.text).toContain("Anna");
  expect(message.text).toContain("Name");
  expect(message.text).toContain(`https://instance.example/projects/cake-shop/leads/${first}`);
  expect(message.from).toBe("Birta <no-reply@instance.example>");
});

test("the digest names the form by its title and a consent in words", async () => {
  expect((await declareForm(project.id, "order", "Cake order", [
    { key: "name", type: "short_text", required: true },
    { key: "agree", type: "consent", required: false },
  ])).kind).toBe("declared");
  await arrive();

  await closeWindows();
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("unreachable");
  expect(message.text).toContain("Cake order");
  // A consent box is a word in the reader's language, not the raw `true` an agent
  // would be handed.
  expect(message.text).toContain("Consent: yes");
});

test("leads arriving inside one window make one message, and the next one starts over", async () => {
  await arrive();
  await arrive();
  expect(await closeWindows()).toBe(1);
  expect(mail.to(OWNER)).toHaveLength(1);

  await arrive();
  expect(await closeWindows()).toBe(1);
  // A second message, not a second copy of the first: the new window is its own.
  expect(mail.to(OWNER)).toHaveLength(2);
  const second = mail.to(OWNER)[1];
  if (second === undefined) throw new Error("unreachable");
  expect(second.text.match(/cake-shop\/leads\//g)).toHaveLength(1);
});

test("the message lists leads in the order they arrived, not in id order", async () => {
  const first = await arrive();
  const second = await arrive();
  const third = await arrive();
  // The same instant for all three, which is what a burst actually looks like: the
  // order can then come only from the queue's own sequence.
  await db.execute(
    `update notification_pending set created_at = now() - interval '${WINDOW + 1} seconds'`,
  );

  await sweepDigests(AMPLE_BUDGET_MS);
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("expected a message to the owner");
  const listed = [...message.text.matchAll(/cake-shop\/leads\/([\w-]+)/g)].map((m) => m[1]);
  expect(listed).toEqual([first, second, third]);
});

test("nothing leaves for a project its owner deleted while the window was open", async () => {
  await arrive();
  await softDeleteProject(project.id);
  await closeWindows();
  expect(mail.sent).toHaveLength(0);
});

test("a message the provider rejects costs nothing but itself", async () => {
  mail.restore();
  mail = captureMail({ failFor: OWNER });
  await share("anna");
  await arrive();

  await closeWindows();
  // The owner's copy was refused; the member's still went, and the pass did not throw.
  expect(mail.to(OWNER)).toHaveLength(0);
  expect(mail.to(ANNA)).toHaveLength(1);
});

test("leads are mailed only to the roles that may read them", async () => {
  await share("anna", "comment");
  await arrive();

  await closeWindows();
  // The comment role has no leads in the panel, so none in the inbox.
  expect(mail.to(OWNER)).toHaveLength(1);
  expect(mail.to(ANNA)).toHaveLength(0);
});

// --- remarks ----------------------------------------------------------------------

test("remarks are mailed to the comment role but not to the view role", async () => {
  await seedUser(db, "boris", "boris@example.com");
  await share("anna", "comment");
  await share("boris", "view");
  const v = await version();
  await setActivePublication(project.id, v.id);
  await remark(v, account("owner"), "Fix the heading");

  await closeWindows();
  expect(mail.to(ANNA)).toHaveLength(1);
  // The view role sees no threads.
  expect(mail.to("boris@example.com")).toHaveLength(0);
});

test("a closed remarks window says which version, how many, who and what", async () => {
  await share("anna");
  const v = await version();
  await setActivePublication(project.id, v.id);
  await remark(v, account("anna"), "Fix the heading");

  expect(await closeWindows()).toBe(1);
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("unreachable");
  expect(message.subject).toContain("Pâtisserie Maria");
  expect(message.text).toContain(`v${v.version}`);
  // Signed exactly as the version signs it — the account's name.
  expect(message.text).toContain("anna");
  expect(message.text).toContain("Fix the heading");
  // The way in is the project's address, where remarks are left now — not the
  // version's own address.
  expect(message.text).toContain(`https://${HOST}/`);
  expect(message.text).not.toContain(v.token);
});

test("a remark of a change alone reads as its change line", async () => {
  await share("anna");
  const v = await version();
  await setActivePublication(project.id, v.id);
  await remark(v, account("anna"), "", { text: "Handmade ceramics" });
  const style: StyleValue[] = [
    { name: "font-size", value: "48px" },
    { name: "color", value: "#8a3b12" },
  ];
  await remark(v, account("anna"), "", { style });

  expect(await closeWindows()).toBe(1);
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("unreachable");
  expect(message.text).toContain("New text: Handmade ceramics");
  expect(message.text).toContain("New style: Font size, Text color");
  expect(message.html).toContain("New text: Handmade ceramics");
});

test("a remark whose words were edited away reads as its change line", async () => {
  await share("anna");
  const v = await version();
  await setActivePublication(project.id, v.id);
  await remark(v, account("anna"), "Shorter", { text: "Handmade ceramics" });
  const [thread] = await listThreads(project.id, v.id);
  const first = thread?.messages[0];
  if (first === undefined) throw new Error("unreachable");
  await editMessage(project.id, first.id, "");

  expect(await closeWindows()).toBe(1);
  const text = mail.to(OWNER)[0]?.text ?? "";
  expect(text).toContain("New text: Handmade ceramics");
  expect(text).not.toContain("Shorter");
});

test("remarks left on two versions come in one message, each group naming its version", async () => {
  await share("anna");
  const v1 = await version();
  const v2 = await recordVersion(project.id, "Second cut", "", "owner", 1024);
  await setActivePublication(project.id, v2.id);
  await remark(v1, account("anna"), "On the old one");
  await remark(v2, account("anna"), "On the new one");

  expect(await closeWindows()).toBe(1);
  const text = mail.to(OWNER)[0]?.text ?? "";
  expect(text).toContain(`v${v1.version}`);
  expect(text).toContain(`v${v2.version}`);
  expect(text.split(`https://${HOST}/`).length - 1).toBe(1);
});

test("a project with nothing to open for remarks mails them without the link", async () => {
  await share("anna");
  const v = await version();
  await remark(v, account("anna"), "No link");
  expect(await closeWindows()).toBe(1);
  const text = mail.to(OWNER)[0]?.text ?? "";
  expect(text).toContain("No link");
  // Nothing published and no draft: there is no address to send anyone to.
  expect(text).not.toContain(HOST);
  expect(text).not.toContain("pages.example/");
});

test("a project with only a draft sends the reader to the draft's address", async () => {
  await share("anna");
  const v = await version();
  const draft = await createDraft(project.id, null, "", "owner");
  await remark(v, account("anna"), "Draft note");
  expect(await closeWindows()).toBe(1);
  const text = mail.to(OWNER)[0]?.text ?? "";
  // Until something is published, the draft is where remarks are left.
  expect(text).toContain(`https://${draft.token}.pages.example/`);
  expect(text).not.toContain(`https://${HOST}/`);
});

test("nobody reads their own remarks back, and a lone author hears nothing", async () => {
  await share("anna");
  const v = await version();
  await remark(v, account("anna"), "My remark");

  await closeWindows();
  // Anna wrote everything in the window, so there is nothing to tell her.
  expect(mail.to(ANNA)).toHaveLength(0);
  expect(mail.to(OWNER)).toHaveLength(1);
});

test("an agent's report reaches the person it wrote for, signed as the agent's", async () => {
  const v = await version();
  const thread = await createThread(scope(v), account("owner"), {
    page: "/",
    selector: "body > h1",
    label: "Heading",
    body: "Larger",
  });
  // The owner wrote the remark and their agent answered it: the answer is not the
  // owner's own words, so it is theirs to read.
  const report = await addMessage(scope(v), thread.id, { ...account("owner"), agent: { name: "Claude" } }, "Made it larger");
  if (!report) throw new Error("no report");
  await enqueueRemark(project.id, report.id);

  expect(await closeWindows()).toBe(1);
  const message = mail.to(OWNER)[0];
  expect(message?.text).toContain("Made it larger");
  expect(message?.text).toContain("Claude · ");
  expect(message?.text).not.toContain("Larger\n");
});

test("a window that reaches nobody is not counted as a digest", async () => {
  const v = await version();
  await remark(v, account("owner"), "Note to self");

  // The lone owner answering their own version: the window closes, the queue empties,
  // and nothing is addressed to anyone. A pass that called that a digest would log one
  // every quarter of an hour for mail that never leaves.
  expect(await closeWindows()).toBe(0);
  expect(mail.sent).toHaveLength(0);
});

test("a member sees the others' remarks without their own", async () => {
  await share("anna");
  const v = await version();
  await remark(v, account("anna"), "Anna's remark");
  await remark(v, account("owner"), "The owner's remark");

  await closeWindows();
  const hers = mail.to(ANNA)[0];
  const his = mail.to(OWNER)[0];
  if (hers === undefined || his === undefined) throw new Error("unreachable");
  expect(hers.text).toContain("The owner's remark");
  expect(hers.text).not.toContain("Anna's remark");
  expect(his.text).toContain("Anna's remark");
  expect(his.text).not.toContain("The owner's remark");
});

test("a remark left by someone reviewing by link reaches everyone with access", async () => {
  await share("anna");
  const v = await version();
  // A guest identity is the project's.
  await db.insert(schema.reviewGuest).values({ id: "g1", projectId: project.id, nickname: "Quiet Fox" });
  await remark(v, guest("g1"), "The button does not work");

  await closeWindows();
  for (const address of [OWNER, ANNA]) {
    const message = mail.to(address)[0];
    if (message === undefined) throw new Error(`expected a message to ${address}`);
    // Signed with the nickname the project issued, exactly as the page signs it.
    expect(message.text).toContain("Quiet Fox");
    expect(message.text).toContain("The button does not work");
  }
});

// --- who is on the list -----------------------------------------------------------

test("a person whose access was taken away stops receiving the project's mail", async () => {
  await share("anna");
  expect(await revokeAccess(project.id, "anna")).toBe(true);

  await arrive();
  await closeWindows();
  expect(mail.to(ANNA)).toHaveLength(0);
  expect(mail.to(OWNER)).toHaveLength(1);
});

test("leads and remarks of one project are two windows, and two messages", async () => {
  const v = await version();
  await arrive();
  await remark(v, account("anna"), "Remark");

  expect(await closeWindows()).toBe(2);
  const messages = mail.to(OWNER);
  expect(messages).toHaveLength(2);
  // Never folded together: a lead and a remark are different news.
  const subjects = messages.map((message) => message.subject);
  expect(new Set(subjects).size).toBe(2);
});

// --- leads are never locked -------------------------------------------

test("a lead late in the month is mailed in full like the first one", async () => {
  await arriveLateInMonth();

  await closeWindows();
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("expected a message to the owner");
  expect(message.text).toContain("Anna");
});

// --- the message is one message ---------------------------------------------------

test("an oversized window is split across passes instead of becoming one message", async () => {
  for (let i = 0; i < DIGEST_BATCH_MAX + 3; i++) await arrive();

  expect(await closeWindows()).toBe(1);
  const first = mail.to(OWNER)[0];
  if (first === undefined) throw new Error("expected a first message");
  expect(first.text.match(/cake-shop\/leads\//g)).toHaveLength(DIGEST_BATCH_MAX);

  // The remainder is still queued — nothing was dropped by the cap.
  expect(await closeWindows()).toBe(1);
  const second = mail.to(OWNER)[1];
  if (second === undefined) throw new Error("expected a second message");
  expect(second.text.match(/cake-shop\/leads\//g)).toHaveLength(3);
});

test("a remark keeps the blank lines its author typed", async () => {
  await share("anna");
  const v = await version();
  await remark(v, account("anna"), "First.\n\nSecond.");

  await closeWindows();
  const message = mail.to(OWNER)[0];
  if (message === undefined) throw new Error("expected a message to the owner");
  // The plain-text half must not tidy up what somebody wrote — the HTML half keeps it.
  expect(message.text).toContain("First.\n\nSecond.");
});
