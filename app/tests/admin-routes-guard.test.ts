// Every admin API answers 404 to anyone but an unbanned admin — the
// signed-out, an ordinary account and a banned admin alike — and nothing is changed by
// the call. The routes are found on disk, so a route added later is covered too.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { Glob } from "bun";
import { eq } from "drizzle-orm";
import path from "node:path";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";

import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { captureMail, type MailCapture } from "./helpers/mail";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const APP_ROOT = path.join(import.meta.dir, "..");
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
// A real-looking id, so a route reaches its guard and not a shape check.
const PAGE_HASH = "0".repeat(26);

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;

let db: TestDb;
let mail: MailCapture;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  mail = captureMail();
  await seedUser(db, "plain", "plain@example.com");
  await seedUser(db, "boss", "boss@instance.example");
  await seedUser(db, "target", "target@example.com");
  await db.update(schema.user).set({ isAdmin: true }).where(eq(schema.user.id, "boss"));
  await db.insert(schema.project).values({ id: "p1", userId: "target", slug: "site", name: "Site" });
});

afterEach(async () => {
  restoreAuth();
  mail.restore();
  setTestDb(undefined);
  await closeTestDb(db);
});

/** Narrow a module export to a route handler. */
function isHandler(value: unknown): value is Handler {
  return typeof value === "function";
}

/** Every admin route file with its exported handlers. */
async function adminRoutes(): Promise<Array<{ file: string; method: string; handler: Handler }>> {
  const found: Array<{ file: string; method: string; handler: Handler }> = [];
  for await (const file of new Glob("app/api/admin/**/route.ts").scan(APP_ROOT)) {
    const mod: Record<string, unknown> = await import(path.join(APP_ROOT, file));
    for (const method of METHODS) {
      const handler = mod[method];
      if (isHandler(handler)) found.push({ file, method, handler });
    }
  }
  return found;
}

/** Call a route as a JSON request with every dynamic segment filled in. */
async function callRoute(handler: Handler, method: string): Promise<Response> {
  const req = new Request("https://instance.example/api/admin/x", {
    method,
    headers: { "content-type": "application/json" },
    body: method === "GET" ? undefined : JSON.stringify({ email: "new@example.com" }),
  });
  return handler(req, { params: Promise.resolve({ id: "target", hash: PAGE_HASH }) });
}

/** What an admin action would have left behind, to show nothing happened. */
async function sideEffects(): Promise<number> {
  const counts = await Promise.all([
    db.select().from(schema.accountBan),
    db.select().from(schema.projectBlock),
    db.select().from(schema.issuedPassword),
    db.select().from(schema.user),
  ]);
  return counts.reduce((sum, rows) => sum + rows.length, 0);
}

test("there are admin routes to guard", async () => {
  expect((await adminRoutes()).length).toBeGreaterThanOrEqual(8);
});

for (const who of ["signed out", "an ordinary account", "a banned admin"] as const) {
  test(`every admin route is 404 for ${who} and changes nothing`, async () => {
    if (who === "signed out") mockSession(null);
    if (who === "an ordinary account") mockSession("plain", "plain@example.com");
    if (who === "a banned admin") {
      await db.insert(schema.accountBan).values({ userId: "boss", bannedByEmail: "x@instance.example" });
      mockSession("boss", "boss@instance.example");
    }
    const before = await sideEffects();
    for (const { file, method, handler } of await adminRoutes()) {
      const res = await callRoute(handler, method);
      expect({ file, method, status: res.status }).toEqual({ file, method, status: 404 });
    }
    expect(await sideEffects()).toBe(before);
    expect(mail.sent).toEqual([]);
  });
}

test("an unbanned admin gets past the guard", async () => {
  mockSession("boss", "boss@instance.example");
  const routes = await adminRoutes();
  const ban = routes.find((r) => r.file.endsWith("users/[id]/ban/route.ts") && r.method === "PUT");
  if (ban === undefined) throw new Error("ban route not found");
  expect((await callRoute(ban.handler, "PUT")).status).toBe(200);
  expect(await db.select().from(schema.accountBan)).toHaveLength(1);
});

// Routes that read who is calling yet need no ban check of their own: Better Auth's own
// handler (signing in and out must keep working).
const BAN_CHECK_EXEMPT = new Set(["app/api/auth/[...all]/route.ts"]);
const READS_CALLER = /getSession|ownerFromSession|resolveOwner|panelSession|mcpCaller/;
const CHECKS_BAN = /bannedRefusal|projectForRequest|requireAdminApi|accountBannedResponse|guardMcpTools|isBanned/;

test("every route that reads its caller also refuses a banned one", async () => {
  const unguarded: string[] = [];
  for (const pattern of ["app/api/**/route.ts", "app/mcp/**/route.ts"]) {
    for await (const file of new Glob(pattern).scan(APP_ROOT)) {
      const source = await Bun.file(path.join(APP_ROOT, file)).text();
      if (READS_CALLER.test(source) && !CHECKS_BAN.test(source) && !BAN_CHECK_EXEMPT.has(file)) {
        unguarded.push(file);
      }
    }
  }
  expect(unguarded).toEqual([]);
});
