// The online MCP serves both protocol eras from one stateless route: a 2025-era client
// that opens with `initialize` and a 2026-07-28 client that opens with `server/discover`
// see the same tools, the events capability, and the same refusals for a banned account.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

import * as nextServer from "next/server";

import * as session from "@/lib/mcp/session";

const realSession = { ...session };
const realNextServer = { ...nextServer };
const CALLER = { userId: "owner", clientId: "chat-1" };

// The bearer itself is covered by mcp-auth.test.ts; here every request is the owner's.
mock.module("@/lib/mcp/session", () => ({
  ...realSession,
  mcpCaller: () => Promise.resolve(CALLER),
}));
// after() needs a Next request scope; the analytics flush it schedules is not under test.
mock.module("next/server", () => ({ ...realNextServer, after: () => {} }));

afterAll(() => {
  mock.module("@/lib/mcp/session", () => realSession);
  mock.module("next/server", () => realNextServer);
});

const { banAccount } = await import("@/lib/admin/ban");
const { setTestDb } = await import("@/lib/db");
const route = await import("@/app/mcp/route");
const { POST } = route;
const { captureMail } = await import("./helpers/mail");
const { closeTestDb, makeTestDb, seedUser } = await import("./helpers/test-db");

let db: Awaited<ReturnType<typeof makeTestDb>>;
let mail: ReturnType<typeof captureMail>;
let client: Client | undefined;
/** Every response body the route sent, as the wire carried it. */
let wire: string[] = [];

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  mail = captureMail();
  wire = [];
  await seedUser(db, "owner", "owner@example.com");
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  mail.restore();
  setTestDb(undefined);
  await closeTestDb(db);
});

/** A 2026-07-28 client connected to the route, with every request served in-process. */
async function connect(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("https://birta.test/mcp"), {
    fetch: async (url, init) => {
      const res = await POST(new Request(url, init));
      wire.push(await res.clone().text());
      return res;
    },
  });
  client = new Client(
    { name: "era-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await client.connect(transport);
  return client;
}

/**
 * One JSON-RPC request the way a 2025-era client sends it, answered by the route. Raw
 * rather than through the SDK client: its legacy mode stalls after `initialize` under a
 * loaded full run, while the deployed instance serves real 2025 clients fine.
 */
async function legacyCall(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await POST(
    new Request("https://birta.test/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(method === "initialize" ? {} : { "MCP-Protocol-Version": LEGACY_VERSION }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  wire.push(text);
  // A 2025 answer may come as a single server-sent event.
  const data = text.split("\n").find((line) => line.startsWith("data: "));
  const parsed: unknown = JSON.parse(data === undefined ? text : data.slice("data: ".length));
  if (typeof parsed !== "object" || parsed === null || !("result" in parsed)) {
    throw new Error(`no result for ${method}: ${text}`);
  }
  const result: unknown = parsed.result;
  if (typeof result !== "object" || result === null) throw new Error(`bad result for ${method}`);
  return { ...result };
}

const LEGACY_VERSION = "2025-11-25";

/** Open a 2025-era conversation: the handshake every such client starts with. */
async function legacyInitialize(): Promise<Record<string, unknown>> {
  return legacyCall("initialize", {
    protocolVersion: LEGACY_VERSION,
    capabilities: {},
    clientInfo: { name: "era-test", version: "1.0.0" },
  });
}

// The first request builds the whole tool set cold; under a full run that is slow.
const TIMEOUT_MS = 30_000;

test("a 2025-era (initialize) client sees the tools and the events capability", async () => {
  const init = await legacyInitialize();
  expect(init.protocolVersion).toBe(LEGACY_VERSION);
  expect(wire.join("\n")).toContain('"events":{');
  const { tools } = await legacyCall("tools/list", {});
  expect(JSON.stringify(tools)).toContain('"name":"list_projects"');
}, TIMEOUT_MS);

test("a 2026-07-28 (server/discover) client sees the tools and the events capability", async () => {
  const chat = await connect();
  // Read off the wire: the v2 client drops capability keys it does not know, while
  // ChatGPT and our plugins read `events` from the raw answer.
  expect(wire.join("\n")).toContain('"events":{');
  const { tools } = await chat.listTools();
  expect(tools.map((tool) => tool.name)).toContain("list_projects");
}, TIMEOUT_MS);

test("a 2025-era (initialize) client of a banned account is refused", async () => {
  await banAccount("owner", "admin@instance.example");
  await legacyInitialize();
  const result = await legacyCall("tools/call", { name: "list_projects", arguments: {} });
  expect(result.isError).toBe(true);
}, TIMEOUT_MS);

test("a 2026-07-28 (server/discover) client of a banned account is refused", async () => {
  await banAccount("owner", "admin@instance.example");
  const chat = await connect();
  const result = await chat.callTool({ name: "list_projects", arguments: {} });
  expect(result.isError).toBe(true);
}, TIMEOUT_MS);

test("the route serves POST only, so the framework answers a GET stream with 405", () => {
  expect(route).not.toHaveProperty("GET");
  expect(route).not.toHaveProperty("DELETE");
});
