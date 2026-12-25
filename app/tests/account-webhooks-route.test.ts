// The endpoints behind the webhooks section of the settings page: session only, the key
// never read back, and one account never reaching another's.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { setTestWebhookSender, type WebhookCall } from "@/lib/webhooks/send";

import { mockSession, restoreAuth } from "./helpers/auth-mock";
import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const { GET, POST } = await import("@/app/api/account/webhooks/route");
const { PATCH, DELETE } = await import("@/app/api/account/webhooks/[id]/route");
const { POST: TEST } = await import("@/app/api/account/webhooks/test/route");

const ENV: Record<string, string> = {
  LOG_LEVEL: "error",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta Ltd",
  COMPANY_CONTACT_EMAIL: "hello@example.com",
  COMPANY_ABUSE_EMAIL: "abuse@example.com",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));
const URL_ = "http://localhost/api/account/webhooks";

let db: TestDb;
let savedEnv: Map<string, string | undefined>;
let calls: WebhookCall[];

beforeEach(async () => {
  savedEnv = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "u1@example.com");
  await seedUser(db, "u2", "u2@example.com");
  mockSession("u1", "u1@example.com");
  calls = [];
  setTestWebhookSender(async (call) => {
    calls.push(call);
    return { ok: true, status: 200, body: "" };
  });
});

afterEach(async () => {
  setTestWebhookSender(undefined);
  restoreAuth();
  setTestDb(undefined);
  restoreEnv(savedEnv);
  await closeTestDb(db);
});

function req(method: string, body?: unknown, path = ""): Request {
  return new Request(`${URL_}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const VALID = {
  name: "Bot",
  url: "https://hooks.example.com/routine/1",
  key: "secret-key",
  onMessage: true,
  messageMode: "mention",
  agentScope: "any",
  handles: [],
  onLead: false,
};

interface View {
  id: string;
  hasKey: boolean;
  enabled: boolean;
  url: string;
  name: string;
}

async function create(body: unknown = VALID): Promise<View> {
  const res = await POST(req("POST", body));
  expect(res.status).toBe(201);
  return ((await res.json()) as { webhook: View }).webhook;
}

async function list(): Promise<View[]> {
  return ((await (await GET(req("GET"))).json()) as { webhooks: View[] }).webhooks;
}

test("nobody signed in reaches any of it", async () => {
  mockSession(null);
  expect((await GET(req("GET"))).status).toBe(401);
  expect((await POST(req("POST", VALID))).status).toBe(401);
  expect((await PATCH(req("PATCH", VALID), ctx("x"))).status).toBe(401);
  expect((await DELETE(req("DELETE"), ctx("x"))).status).toBe(401);
  expect((await TEST(req("POST", { url: VALID.url }))).status).toBe(401);
  expect(calls).toHaveLength(0);
});

test("a created webhook is listed without its key, which is stored sealed", async () => {
  const made = await create();
  expect(made.hasKey).toBe(true);
  expect(JSON.stringify(await list())).not.toContain("secret-key");
  const rows = await db.query.accountWebhook.findMany();
  expect(rows[0]?.key).not.toBeNull();
  expect(rows[0]?.key).not.toContain("secret-key");
});

test("input that is not a webhook is refused by name", async () => {
  const code = async (body: unknown): Promise<unknown> => {
    const res = await POST(req("POST", body));
    expect(res.status).toBe(400);
    return ((await res.json()) as { code: unknown }).code;
  };
  expect(await code({ ...VALID, name: " " })).toBe("name_required");
  expect(await code({ ...VALID, name: "x".repeat(81) })).toBe("name_too_long");
  expect(await code({ ...VALID, url: "http://hooks.example.com/x" })).toBe("bad_url");
  expect(await code({ ...VALID, url: "https://127.0.0.1/x" })).toBe("bad_url");
  expect(await code({ ...VALID, key: "two\nlines" })).toBe("bad_key");
  expect(await code({ ...VALID, onMessage: false })).toBe("no_events");
  expect(await code({ ...VALID, agentScope: "selected" })).toBe("no_agents");
  expect(await code("nope")).toBe("bad_request");
  expect(await list()).toHaveLength(0);
});

test("an account holds a bounded number of webhooks", async () => {
  for (let i = 0; i < 20; i++) await create();
  const res = await POST(req("POST", VALID));
  expect(res.status).toBe(409);
});

test("editing keeps the key unless a new one is typed or it is removed", async () => {
  const made = await create();
  const { key: _key, ...noKey } = VALID;
  let res = await PATCH(req("PATCH", { ...noKey, name: "Renamed" }), ctx(made.id));
  let view = ((await res.json()) as { webhook: View }).webhook;
  expect(view.name).toBe("Renamed");
  expect(view.hasKey).toBe(true);
  res = await PATCH(req("PATCH", { ...noKey, key: null }), ctx(made.id));
  view = ((await res.json()) as { webhook: View }).webhook;
  expect(view.hasKey).toBe(false);
});

test("the row's switch turns the webhook off and on without touching the rest", async () => {
  const made = await create();
  const res = await PATCH(req("PATCH", { enabled: false }), ctx(made.id));
  expect(res.status).toBe(200);
  const [row] = await list();
  expect(row?.enabled).toBe(false);
  expect(row?.name).toBe("Bot");
  expect(row?.hasKey).toBe(true);
});

test("another account's webhook reads as absent", async () => {
  const made = await create();
  mockSession("u2", "u2@example.com");
  expect(await list()).toHaveLength(0);
  expect((await PATCH(req("PATCH", { enabled: false }), ctx(made.id))).status).toBe(404);
  expect((await PATCH(req("PATCH", VALID), ctx(made.id))).status).toBe(404);
  expect((await DELETE(req("DELETE"), ctx(made.id))).status).toBe(404);
  // Nor does its stored key go out on a test this account asks for.
  await TEST(req("POST", { url: VALID.url, id: made.id }));
  expect(calls[0]?.key).toBeNull();
  mockSession("u1", "u1@example.com");
  expect((await list())[0]?.enabled).toBe(true);
});

test("delete removes the webhook", async () => {
  const made = await create();
  expect((await DELETE(req("DELETE"), ctx(made.id))).status).toBe(200);
  expect(await list()).toHaveLength(0);
});

test("a test call goes to the address and key as typed, or to the saved key when untouched", async () => {
  const made = await create();
  let res = await TEST(req("POST", { url: "https://hooks.example.com/other", key: "typed" }));
  expect(await res.json()).toEqual({ ok: true, status: 200 });
  expect(calls[0]).toMatchObject({ url: "https://hooks.example.com/other", key: "typed" });
  await TEST(req("POST", { url: VALID.url, id: made.id }));
  expect(calls[1]?.key).toBe("secret-key");
  await TEST(req("POST", { url: VALID.url }));
  expect(calls[2]?.key).toBeNull();
  res = await TEST(req("POST", { url: "https://10.0.0.1/x" }));
  expect(res.status).toBe(400);
  expect(calls).toHaveLength(3);
});

test("a refused test says so and how", async () => {
  setTestWebhookSender(async () => ({ ok: false, status: 401, error: "http_4xx" }));
  const res = await TEST(req("POST", { url: VALID.url, key: "wrong" }));
  expect(await res.json()).toEqual({ ok: false, status: 401, reason: "http_4xx" });
});
