// The authorization server over the real schema. The other OAuth tests run on the
// memory adapter, which enforces no keys; a foreign key pointing at the wrong column
// broke every registration on a deployed instance while they stayed green.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

import * as cimdNodeReal from "@better-auth/cimd/node";

const realCimdNode = { ...cimdNodeReal };
const CIMD_CLIENT_ID = "https://chat.example/oauth/client.json";
const DOCS = "https://docs.example";
mock.module("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    // Documents that do not read cleanly, for the scope lookup's failure paths.
    if (url === `${DOCS}/broken.json`) return new Response("down", { status: 500 });
    if (url === `${DOCS}/not-json.json`) return new Response("<html>", { status: 200 });
    if (url === `${DOCS}/odd-scope.json`) return Response.json({ client_id: url, scope: 5 });
    if (url === `${DOCS}/listed.json`) return Response.json({ client_id: url, scope: "openid profile" });
    if (url === `${DOCS}/thrown.json`) throw new TypeError("metadata request closed before a response");
    if (url !== CIMD_CLIENT_ID) return new Response(null, { status: 404 });
    return Response.json({
      client_id: CIMD_CLIENT_ID,
      client_name: "Metadata chat",
      redirect_uris: ["https://chat.example/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
  },
}));

import { buildAuthOptions } from "../lib/auth";
import { metadataDocumentScopes } from "../lib/mcp/authorize-defaults";
import { withCurrentOAuthPath } from "../lib/mcp/oauth-legacy-paths";
import { setTestDb } from "../lib/db";
import * as schema from "../lib/db/schema";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  // Required by getConfig(); never connected to (memory adapter).
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: "http://localhost:3000",
  // Our own hosts a chat's callback may not point at.
  SITE_BASE_DOMAIN: "pages.example",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "5",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  LOG_LEVEL: "error",
  // buildAuthOptions validates the mail config too (fail-fast);
  // the mock provider keeps these tests off the network.
  // A stack with mail: the code door is open; the sender itself is mocked above.
  SMTP_URL: "smtp://127.0.0.1:2525",
  EMAIL_FROM: "Birta <no-reply@example.com>",
  EMAIL_SEND_MAX_ATTEMPTS: "3",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  // Required like every other setting: a stack answers whether Google is a way in.
  GOOGLE_SIGNIN_ENABLED: "false",
  GITHUB_SIGNIN_ENABLED: "false",
  OAUTH_SIGNIN_ENABLED: "false",
  // mcpUnauthorized() names the edition's brand in its 401 message (config-driven).
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "SP Krou Tech",
  COMPANY_CONTACT_EMAIL: "hello@instance.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let db: TestDb;
let savedEnv: Map<string, string | undefined>;
beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  db = await makeTestDb();
  setTestDb(db);
});
afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
});
afterAll(() => {
  mock.module("@better-auth/cimd/node", () => realCimdNode);
});

test("both ways a chat introduces itself store its client and its link to /mcp", async () => {
  const auth = betterAuth(buildAuthOptions(drizzleAdapter(db, { provider: "pg", schema })));

  const registered = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Registered chat",
        redirect_uris: ["https://chat.example/callback"],
        token_endpoint_auth_method: "none",
      }),
    }),
  );
  expect(registered.status).toBe(201);

  // A metadata-document chat is stored on its first authorize, before the sign-in bounce.
  const authorize = new URL("http://localhost:3000/api/auth/oauth2/authorize");
  for (const [key, value] of Object.entries({
    client_id: CIMD_CLIENT_ID,
    redirect_uri: "https://chat.example/callback",
    response_type: "code",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    state: "st-1",
  })) {
    authorize.searchParams.set(key, value);
  }
  const bounced = await auth.handler(new Request(authorize));
  expect(bounced.status).toBe(302);
  expect(new URL(bounced.headers.get("Location") ?? "", "http://localhost:3000").pathname).toBe("/login");

  const links = await db.select().from(schema.oauthClientResource);
  expect(links.map((link) => link.resourceId)).toEqual([
    "http://localhost:3000/mcp",
    "http://localhost:3000/mcp",
  ]);
});

test("a chat that remembers the old endpoints still reaches the authorization server", async () => {
  const auth = betterAuth(buildAuthOptions(drizzleAdapter(db, { provider: "pg", schema })));
  const old = (path: string, init?: RequestInit): Promise<Response> =>
    auth.handler(withCurrentOAuthPath(new Request(`http://localhost:3000/api/auth/mcp/${path}`, init)));

  const registered = await old("register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Old chat",
      redirect_uris: ["https://chat.example/callback"],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(registered.status).toBe(201);
  const { client_id: clientId } = (await registered.json()) as { client_id: string };

  // A refresh token from before the move is dead: the chat must hear invalid_grant.
  const refreshed = await old("token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: "from-the-old-plugin", client_id: clientId }),
  });
  expect(refreshed.status).toBe(400);
  expect(((await refreshed.json()) as { error: string }).error).toBe("invalid_grant");

  const authorize = await old(
    `authorize?${new URLSearchParams({
      client_id: clientId,
      redirect_uri: "https://chat.example/callback",
      response_type: "code",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    }).toString()}`,
  );
  expect(authorize.status).toBe(302);
  expect(new URL(authorize.headers.get("Location") ?? "", "http://localhost:3000").pathname).toBe("/login");
});

test("only the old OAuth endpoints are moved", () => {
  const moved = withCurrentOAuthPath(new Request("https://birta.test/api/auth/mcp/token?x=1"));
  expect(moved.url).toBe("https://birta.test/api/auth/oauth2/token?x=1");
  const other = new Request("https://birta.test/api/auth/mcp/get-session");
  expect(withCurrentOAuthPath(other)).toBe(other);
  const session = new Request("https://birta.test/api/auth/get-session");
  expect(withCurrentOAuthPath(session)).toBe(session);
});

test("a metadata document that does not read cleanly leaves the chat as it asked", async () => {
  // Unknown (undefined) means no offline_access is added; the provider then decides.
  for (const name of ["broken", "not-json", "odd-scope", "thrown"]) {
    expect(await metadataDocumentScopes(`${DOCS}/${name}.json`)).toBeUndefined();
  }
  expect(await metadataDocumentScopes("http://docs.example/plain.json")).toBeUndefined();
  expect(await metadataDocumentScopes(`${DOCS}/listed.json`)).toEqual(["openid", "profile"]);
  // A document that lists no scope may ask for any.
  expect(await metadataDocumentScopes(CIMD_CLIENT_ID)).toBeNull();
});
