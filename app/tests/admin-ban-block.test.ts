// Banning an account and blocking a project — each applies once and
// mails once, a mail that did not go is noted, an admin cannot be banned — and what a
// ban or a block does where it is felt: the panel's API, the site and its own domain,
// the lead form, and the online MCP's tools.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { McpServer } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { banAccount, liftBan } from "@/lib/admin/ban";
import { blockProject, unblockProject } from "@/lib/admin/block";
import { guardMcpTools } from "@/lib/admin/mcp-guard";
import { isBanned, isProjectBlocked } from "@/lib/admin/state";
import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import { projectForRequest } from "@/lib/projects/http";
import { createProject, setActivePublication, type Project } from "@/lib/projects/repo";

import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { captureMail, type MailCapture } from "./helpers/mail";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const ADMIN = "admin@instance.example";
const OWNER_EMAIL = "owner@example.com";

let db: TestDb;
let mail: MailCapture;
let site: Project;
let client: Client | undefined;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  mail = captureMail();
  await seedUser(db, "owner", OWNER_EMAIL);
  site = await createProject("owner", { name: "Cake shop", slug: "cake-shop" });
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  restoreAuth();
  mail.restore();
  setTestDb(undefined);
  await closeTestDb(db);
});

/** The ban row of an account, or undefined. */
async function banRow(userId: string): Promise<typeof schema.accountBan.$inferSelect | undefined> {
  const [row] = await db.select().from(schema.accountBan).where(eq(schema.accountBan.userId, userId));
  return row;
}

test("a ban applies once and mails the owner once, naming the administrator", async () => {
  expect(await banAccount("owner", ADMIN)).toEqual({ kind: "banned" });
  expect(await banAccount("owner", "other@instance.example")).toEqual({ kind: "already" });
  expect(await isBanned("owner")).toBe(true);
  const sent = mail.to(OWNER_EMAIL);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain("contact your administrator");
  const row = await banRow("owner");
  expect(row?.bannedByEmail).toBe(ADMIN);
  expect(row?.emailFailed).toBe(false);
});

test("a ban mail that did not go is noted on the ban", async () => {
  // The mail server refuses the owner's address outright.
  mail.restore();
  mail = captureMail({ failFor: OWNER_EMAIL });
  expect(await banAccount("owner", ADMIN)).toEqual({ kind: "banned" });
  expect((await banRow("owner"))?.emailFailed).toBe(true);
});

test("on a stack without mail a ban sends nothing and notes nothing as not sent", async () => {
  const fixedOtp = process.env.AUTH_FIXED_OTP;
  process.env.SMTP_URL = "";
  delete process.env.AUTH_FIXED_OTP;
  try {
    expect(await banAccount("owner", ADMIN)).toEqual({ kind: "banned" });
    expect(mail.sent).toEqual([]);
    expect((await banRow("owner"))?.emailFailed).toBe(false);
  } finally {
    if (fixedOtp !== undefined) process.env.AUTH_FIXED_OTP = fixedOtp;
  }
});

test("an admin cannot be banned, a missing account is gone, and lifting is silent", async () => {
  await seedUser(db, "boss", "boss@instance.example");
  await db.update(schema.user).set({ isAdmin: true }).where(eq(schema.user.id, "boss"));
  expect(await banAccount("boss", ADMIN)).toEqual({ kind: "admin" });
  expect(await banAccount("nobody", ADMIN)).toEqual({ kind: "gone" });

  await banAccount("owner", ADMIN);
  await liftBan("owner");
  await liftBan("owner");
  expect(await isBanned("owner")).toBe(false);
  // Only the ban itself mailed.
  expect(mail.sent).toHaveLength(1);
});

test("a block applies once and mails once; unblocking is silent", async () => {
  expect(await blockProject(site.id, ADMIN)).toEqual({ kind: "blocked" });
  expect(await blockProject(site.id, ADMIN)).toEqual({ kind: "already" });
  expect(await isProjectBlocked(site)).toBe(true);
  const sent = mail.to(OWNER_EMAIL);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.text).toContain("Cake shop");
  expect(sent[0]?.text).toContain("cake-shop.pages.example");

  await unblockProject(site.id);
  expect(await isProjectBlocked(site)).toBe(false);
  expect(mail.sent).toHaveLength(1);
});

test("a deleted project cannot be blocked", async () => {
  await db.update(schema.project).set({ deletedAt: new Date() }).where(eq(schema.project.id, site.id));
  expect(await blockProject(site.id, ADMIN)).toEqual({ kind: "gone" });
  expect(mail.sent).toEqual([]);
});

test("the owner's ban blocks every project; lifting the project's block keeps it blocked", async () => {
  await db.insert(schema.accountBan).values({ userId: "owner", bannedByEmail: ADMIN });
  expect(await isProjectBlocked(site)).toBe(true);
  await unblockProject(site.id);
  expect(await isProjectBlocked(site)).toBe(true);
});

test("the panel API refuses a banned caller and a change to a blocked project", async () => {
  mockSession("owner", OWNER_EMAIL);
  const req = new Request("https://instance.example/api/projects/cake-shop");
  await db.insert(schema.projectBlock).values({ projectId: site.id, blockedByEmail: ADMIN });

  const read = await projectForRequest(req, "cake-shop");
  expect("project" in read).toBe(true);
  const change = await projectForRequest(req, "cake-shop", { change: true });
  if (!("response" in change)) throw new Error("a change to a blocked project went through");
  expect(change.response.status).toBe(403);
  expect((await change.response.json()).code).toBe("project_blocked");

  await db.insert(schema.accountBan).values({ userId: "owner", bannedByEmail: ADMIN });
  const banned = await projectForRequest(req, "cake-shop");
  if (!("response" in banned)) throw new Error("a banned caller went through");
  expect(banned.response.status).toBe(403);
  expect((await banned.response.json()).code).toBe("account_banned");
});

test("a blocked site and its own domain show the unavailable page, never cached", async () => {
  const version = await recordVersion(site.id, null, "", "owner", 1024);
  await setActivePublication(site.id, version.id);
  await connectDomain("owner", "cake-shop", "example.com");
  await markDomainActive(site.id);
  await db.insert(schema.projectBlock).values({ projectId: site.id, blockedByEmail: ADMIN });

  const { GET: siteGet } = await import("../app/api/site/[project]/[...path]/route");
  const onSite = await siteGet(
    new Request("http://app/api/site/cake-shop/index.html", {
      headers: { host: "cake-shop.pages.example" },
    }),
    { params: Promise.resolve({ project: "cake-shop", path: ["index.html"] }) },
  );
  expect(onSite.status).toBe(403);
  expect(onSite.headers.get("cache-control")).toBe("no-store");
  expect(await onSite.text()).toContain('<html lang="en">');

  const { GET: customGet } = await import("../app/api/custom/[...path]/route");
  const onDomain = await customGet(new Request("http://app/api/custom/index.html", { headers: { host: "example.com" } }), {
    params: Promise.resolve({ path: ["index.html"] }),
  });
  expect(onDomain.status).toBe(403);
  expect(await onDomain.text()).toContain("This site is unavailable.");
});

test("a blocked project's lead form takes nothing", async () => {
  const version = await recordVersion(site.id, null, "", "owner", 1024);
  await setActivePublication(site.id, version.id);
  await db.insert(schema.accountBan).values({ userId: "owner", bannedByEmail: ADMIN });
  const { POST } = await import("../app/api/site/[project]/[...path]/route");
  const res = await POST(
    new Request("http://app/api/site/cake-shop/_forms/contact", {
      method: "POST",
      headers: { host: "cake-shop.pages.example", "content-type": "application/x-www-form-urlencoded" },
      body: "name=Ann",
    }),
    { params: Promise.resolve({ project: "cake-shop", path: ["_forms", "contact"] }) },
  );
  expect(res.status).toBe(403);
  expect((await res.json()).code).toBe("form_unavailable");
  expect(await db.select().from(schema.lead)).toEqual([]);
});

test("a blocked project's version address answers a form with JSON, the page with HTML", async () => {
  const version = await recordVersion(site.id, null, "", "owner", 1024);
  await db.insert(schema.projectBlock).values({ projectId: site.id, blockedByEmail: ADMIN });
  const host = `${version.token}.pages.example`;
  const path = ["_forms", "contact"];
  const { GET, POST } = await import("../app/api/preview/[address]/[...path]/route");
  const ctx = { params: Promise.resolve({ address: version.token, path }) };
  const lead = await POST(
    new Request(`http://${host}/_forms/contact`, {
      method: "POST",
      headers: { host, "content-type": "application/json" },
      body: JSON.stringify({ name: "Ann" }),
    }),
    ctx,
  );
  // The form script of a page already open reads the refusal, as on the project's address.
  expect(lead.status).toBe(403);
  expect((await lead.json()).code).toBe("form_unavailable");
  const page = await GET(new Request(`http://${host}/index.html`, { headers: { host } }), {
    params: Promise.resolve({ address: version.token, path: ["index.html"] }),
  });
  expect(page.status).toBe(403);
  expect(await page.text()).toContain("This site is unavailable.");
});

/** A server with a reading and a changing tool on a project, guarded like /mcp. */
async function guardedClient(ownerId: string): Promise<Client> {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  // As on /mcp: the guard hooks registration, so it goes in first.
  guardMcpTools(server, ownerId);
  const input = z.object({ project: z.string() });
  server.registerTool("read_it", { inputSchema: input, annotations: { readOnlyHint: true } }, async () => ({
    content: [{ type: "text" as const, text: "read" }],
  }));
  server.registerTool("change_it", { inputSchema: input, annotations: { readOnlyHint: false } }, async () => ({
    content: [{ type: "text" as const, text: "changed" }],
  }));
  server.registerTool("revoke_access", { inputSchema: input }, async () => ({
    content: [{ type: "text" as const, text: "revoked" }],
  }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const connected = new Client({ name: "probe", version: "0.0.0" });
  await connected.connect(clientSide);
  client = connected;
  return connected;
}

/** The first text of a tool result and whether it is an error. */
async function call(probe: Client, name: string): Promise<{ text: string; isError: boolean }> {
  const result = await probe.callTool({ name, arguments: { project: "cake-shop" } });
  const content: unknown = result.content;
  const first: unknown = Array.isArray(content) ? content[0] : undefined;
  const text = typeof first === "object" && first !== null && "text" in first ? String(first.text) : "";
  return { text, isError: result.isError === true };
}

test("the agent reads a blocked project but cannot change it, except to remove someone", async () => {
  await db.insert(schema.projectBlock).values({ projectId: site.id, blockedByEmail: ADMIN });
  const probe = await guardedClient("owner");
  expect(await call(probe, "read_it")).toEqual({ text: "read", isError: false });
  const refused = await call(probe, "change_it");
  expect(refused.isError).toBe(true);
  expect(refused.text).not.toBe("changed");
  expect(await call(probe, "revoke_access")).toEqual({ text: "revoked", isError: false });
});

test("a banned account's agent can do nothing at all", async () => {
  await db.insert(schema.accountBan).values({ userId: "owner", bannedByEmail: ADMIN });
  const probe = await guardedClient("owner");
  for (const name of ["read_it", "change_it", "revoke_access"]) {
    const out = await call(probe, name);
    expect(out.isError).toBe(true);
    expect(out.text).toContain("contact your administrator");
  }
});
