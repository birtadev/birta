import "./helpers/open-sign-up";

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import * as cimdNodeReal from "@better-auth/cimd/node";

import * as emailReal from "../lib/email";

const realCimdNode = { ...cimdNodeReal };

// Capture codes "sent" by the auth instance instead of hitting the real stub.
let sentOtps: Array<{ email: string; otp: string }> = [];
mock.module("@/lib/email", () => ({
  sendOtpEmail: async (email: string, otp: string): Promise<void> => {
    sentOtps.push({ email, otp });
  },
}));

// A chat that names its Client ID Metadata Document as client_id; the transport is
// stubbed so the provider reads the document without leaving the process.
const CIMD_CLIENT_ID = "https://chat.example/oauth/client.json";
mock.module("@better-auth/cimd/node", () => ({
  fetchClientMetadataResource: async (input: RequestInfo | URL): Promise<Response> => {
    if (String(input) !== CIMD_CLIENT_ID) return new Response(null, { status: 404 });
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

// Import after the mock so the auth options close over the captured sender.
import * as authModule from "../lib/auth";
import { buildAuthOptions, type Auth } from "../lib/auth";
import { oauthResumeQuery } from "../lib/mcp/oauth-resume";
import { mcpCaller, mcpUnauthorized } from "../lib/mcp/session";

import { setTestDb } from "../lib/db";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

const realAuth = { ...authModule };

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

// The throttles keep their counters in Postgres, so every test gets a database of its
// own: the auth store itself stays in memory.
let throttleDb: TestDb;
beforeEach(async () => {
  throttleDb = await makeTestDb();
  setTestDb(throttleDb);
});
afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(throttleDb);
});

let savedEnv: Map<string, string | undefined>;
beforeEach(() => {
  savedEnv = applyEnv(VALID_ENV);
  sentOtps = [];
});
afterEach(() => {
  restoreEnv(savedEnv);
  mock.module("@/lib/auth", () => realAuth);
});
afterAll(() => {
  mock.module("@/lib/email", () => ({ ...emailReal }));
  mock.module("@better-auth/cimd/node", () => realCimdNode);
});

interface AuthFixture {
  auth: Auth;
  /** The memory adapter's tables, read through a getter: a commit replaces the arrays. */
  table: (name: string) => unknown[];
}

/** Fresh auth over an empty in-memory DB including the OAuth tables. */
function makeAuth(): AuthFixture {
  const tables: Record<string, unknown[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    jwks: [],
    oauthClient: [],
    oauthResource: [],
    oauthClientResource: [],
    oauthRefreshToken: [],
    oauthAccessToken: [],
    oauthConsent: [],
    oauthClientAssertion: [],
  };
  const auth = betterAuth(buildAuthOptions(memoryAdapter(tables)));
  return { auth, table: (name) => tables[name] ?? [] };
}

const EMAIL = "owner@example.com";
const REDIRECT_URI = "https://chat.example/callback";
// Any 43+ char string; the challenge is its S256 hash, base64url without padding.
const VERIFIER = "test-verifier-test-verifier-test-verifier-abc";

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/** Registers a chat client via open dynamic client registration; returns its client_id. */
async function registerClient(auth: Auth, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
        client_name: "test chat",
        ...extra,
      }),
    }),
  );
  if (res.status >= 300) throw new Error(`register: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { client_id: string };
  expect(body.client_id).toBeTruthy();
  return body.client_id;
}

// Better Auth's IP rate-limit store is module-global and would throttle
// repeated sign-ins across tests; give every sign-in its own client IP.
let nextIp = 0;

/** Signs the owner in through the HTTP handler and returns the session cookie. */
async function signInForCookie(auth: Auth): Promise<string> {
  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const last = sentOtps.at(-1);
  if (!last) throw new Error("no OTP was sent");
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": `10.9.0.${++nextIp}`,
      },
      body: JSON.stringify({ email: EMAIL, otp: last.otp }),
    }),
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.getSetCookie().find((c) => c.includes("session_token"));
  if (!setCookie) throw new Error("session cookie was not set");
  return setCookie.split(";")[0];
}

function authorizeUrl(clientId: string, challenge: string, scope = "openid offline_access"): string {
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    scope,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "st-1",
  });
  return `http://localhost:3000/api/auth/oauth2/authorize?${query.toString()}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  id_token?: string;
}

/** Redeems an authorization code the way the chat's callback handler does. */
async function exchangeCode(
  auth: Auth,
  clientId: string,
  code: string,
): Promise<TokenResponse> {
  const token = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: VERIFIER,
      }),
    }),
  );
  expect(token.status).toBe(200);
  const body = (await token.json()) as TokenResponse;
  expect(body.access_token).toBeTruthy();
  expect(body.refresh_token).toBeTruthy();
  return body;
}

/**
 * The owner's first authorize for a chat stops at the consent page; answer it the way
 * the page does and return where the chat's code is sent.
 */
async function allow(auth: Auth, cookie: string, authorize: Response): Promise<string> {
  expect(authorize.status).toBe(302);
  const consent = new URL(authorize.headers.get("Location") ?? "", "http://localhost:3000");
  expect(consent.pathname).toBe("/oauth/consent");
  const answer = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/consent", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:3000" },
      body: JSON.stringify({ accept: true, oauth_query: consent.searchParams.toString() }),
    }),
  );
  expect(answer.status).toBe(200);
  const body = (await answer.json()) as { url: string };
  return body.url;
}

/** Full register → authorize (with session) → consent → token exchange; returns the tokens. */
async function obtainTokens(
  auth: Auth,
): Promise<{ accessToken: string; refreshToken: string; clientId: string }> {
  const clientId = await registerClient(auth);
  const cookie = await signInForCookie(auth);

  const authorize = await auth.handler(
    new Request(authorizeUrl(clientId, await s256(VERIFIER)), { headers: { Cookie: cookie } }),
  );
  const location = new URL(await allow(auth, cookie, authorize));
  expect(location.origin + location.pathname).toBe(REDIRECT_URI);
  expect(location.searchParams.get("state")).toBe("st-1");
  const code = location.searchParams.get("code");
  if (!code) throw new Error("authorize did not issue a code");

  const body = await exchangeCode(auth, clientId, code);
  return { accessToken: body.access_token, refreshToken: body.refresh_token, clientId };
}

/** The id_token's `nonce` claim, or null when the grant lost it on the way. */
function idTokenNonce(idToken: string): string | null {
  const claims: unknown = JSON.parse(
    Buffer.from(idToken.split(".")[1], "base64url").toString(),
  );
  if (typeof claims !== "object" || claims === null || !("nonce" in claims)) return null;
  return typeof claims.nonce === "string" ? claims.nonce : null;
}

/** Points lib/mcp/session's getAuth at this test's memory-backed instance. */
function useAuth(auth: Auth): void {
  mock.module("@/lib/auth", () => ({ ...realAuth, getAuth: () => auth }));
}

/** The id of the one account these tests sign in. */
function firstUserId(table: AuthFixture["table"]): string {
  const [row] = table("user");
  if (typeof row !== "object" || row === null || !("id" in row) || typeof row.id !== "string") {
    throw new Error("no user");
  }
  return row.id;
}

function bearerRequest(token: string | null): Request {
  return new Request("http://localhost:3000/mcp", {
    method: "POST",
    headers: token === null ? {} : { Authorization: `Bearer ${token}` },
  });
}

// --- the OAuth dance ------------------------------------------------------------

test("authorize without a session redirects the chat's request to the login page", async () => {
  const { auth } = makeAuth();
  const clientId = await registerClient(auth);

  const res = await auth.handler(new Request(authorizeUrl(clientId, await s256(VERIFIER))));
  expect(res.status).toBe(302);
  const location = res.headers.get("Location") ?? "";
  expect(location).toContain("/login?");
  expect(location).toContain(`client_id=${clientId}`);
  // The pending authorize request rides along signed, for the login flow to resume.
  expect(new URL(location, "http://localhost:3000").searchParams.get("sig")).toBeTruthy();
});

test("a chat cannot register a callback on a site host; the error says why", async () => {
  const { auth } = makeAuth();
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        redirect_uris: ["https://p--5q2t3hg01v92hbyc4nqn2zekk0.pages.example/index.html"],
        token_endpoint_auth_method: "none",
        client_name: "Doc Preview",
      }),
    }),
  );
  expect(res.status).toBe(400);
  expect(JSON.stringify(await res.json())).toContain("invalid_redirect_uri");
});

test("authorize refuses a callback on a site host even for a registered client", async () => {
  const { auth } = makeAuth();
  const clientId = await registerClient(auth);
  const url = new URL("http://localhost:3000/api/auth/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", "https://website-copy-review.pages.example/cb");
  const res = await auth.handler(new Request(url));
  expect(res.status).toBe(400);
});

test("authorize by POST refuses a callback on a site host too", async () => {
  const { auth } = makeAuth();
  const clientId = await registerClient(auth);
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        response_type: "code",
        redirect_uri: "https://website-copy-review.pages.example/cb",
      }),
    }),
  );
  expect(res.status).toBe(400);
  expect(JSON.stringify(await res.json())).toContain("invalid_redirect_uri");
});

test("the provider's own client management is not there", async () => {
  const { auth } = makeAuth();
  const cookie = await signInForCookie(auth);
  for (const path of ["create-client", "update-client"]) {
    const res = await auth.handler(
      new Request(`http://localhost:3000/api/auth/oauth2/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:3000" },
        body: JSON.stringify({ redirect_uris: ["https://website-copy-review.pages.example/cb"] }),
      }),
    );
    expect(res.status).toBe(404);
  }
});

test("a plain sign-in visit has no parked authorize request to resume", () => {
  expect(oauthResumeQuery({})).toBeNull();
  expect(oauthResumeQuery({ redirect_uri: REDIRECT_URI })).toBeNull();
});

test("the parked authorize request keeps every parameter the chat sent", () => {
  const resumed = new URLSearchParams(
    oauthResumeQuery({
      response_type: "code",
      client_id: "chat-1",
      redirect_uri: REDIRECT_URI,
      scope: "openid offline_access",
      code_challenge: "challenge",
      code_challenge_method: "S256",
      state: "st-1",
      nonce: "n-42",
      resource: "http://localhost:3000",
      prompt: "consent",
      // Next's own param, added when /login is reached by client navigation.
      _rsc: "1ab2c",
    }) ?? "",
  );

  expect(resumed.get("nonce")).toBe("n-42");
  expect(resumed.get("resource")).toBe("http://localhost:3000");
  expect(resumed.get("prompt")).toBe("consent");
  expect(resumed.get("state")).toBe("st-1");
  expect(resumed.get("code_challenge")).toBe("challenge");
  expect(resumed.has("_rsc")).toBe(false);
});

test("what a failed Google detour left on the login page is not handed back to the chat", () => {
  // The marker and Better Auth's own error params belong to the sign-in screen, not
  // to the authorize request the chat parked there.
  const resumed = new URLSearchParams(
    oauthResumeQuery({
      response_type: "code",
      client_id: "chat-1",
      redirect_uri: REDIRECT_URI,
      state: "st-1",
      authError: "google",
      error: "access_denied",
      error_description: "the owner closed the picker",
    }) ?? "",
  );

  expect(resumed.get("state")).toBe("st-1");
  expect(resumed.has("authError")).toBe(false);
  expect(resumed.has("error")).toBe(false);
  expect(resumed.has("error_description")).toBe(false);
});

test("resuming after sign-in issues the grant the chat asked for, nonce included", async () => {
  const { auth } = makeAuth();
  const clientId = await registerClient(auth);

  // The chat's authorize with the params a spec-current client adds; with no
  // session Better Auth bounces it to /login carrying the request in the query.
  const bounced = await auth.handler(
    new Request(
      `${authorizeUrl(clientId, await s256(VERIFIER))}&nonce=n-42&resource=http%3A%2F%2Flocalhost%3A3000%2Fmcp`,
    ),
  );
  expect(bounced.status).toBe(302);
  const login = new URL(bounced.headers.get("Location") ?? "", "http://localhost:3000");

  // What login/page.tsx derives from that query and login-form.tsx replays once
  // the one-time code has created a session.
  const resumed = oauthResumeQuery(Object.fromEntries(login.searchParams));
  const cookie = await signInForCookie(auth);
  expect(resumed).not.toContain("sig=");
  const authorize = await auth.handler(
    new Request(`http://localhost:3000/api/auth/oauth2/authorize?${resumed}`, {
      headers: { Cookie: cookie },
    }),
  );
  const callback = new URL(await allow(auth, cookie, authorize));
  expect(callback.origin + callback.pathname).toBe(REDIRECT_URI);
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("the resumed authorize issued no code");

  // A nonce lost on the detour comes back as an id_token the chat is entitled
  // to reject — the flow would still end on its callback, and still fail there.
  const { id_token } = await exchangeCode(auth, clientId, code);
  expect(id_token).toBeTruthy();
  expect(idTokenNonce(id_token ?? "")).toBe("n-42");
});

test("register → sign in → consent → token yields a bearer token /mcp accepts", async () => {
  const { auth, table } = makeAuth();
  const { accessToken, clientId } = await obtainTokens(auth);
  useAuth(auth);

  const caller = await mcpCaller(bearerRequest(accessToken));
  expect(caller?.clientId).toBe(clientId);
  expect(caller?.userId).toBe(firstUserId(table));
});

test("a chat named by its metadata document connects without registering", async () => {
  const { auth } = makeAuth();
  const cookie = await signInForCookie(auth);
  const callback = new URL(
    await allow(
      auth,
      cookie,
      await auth.handler(
        new Request(authorizeUrl(CIMD_CLIENT_ID, await s256(VERIFIER)), { headers: { Cookie: cookie } }),
      ),
    ),
  );
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("no code");
  const { access_token } = await exchangeCode(auth, CIMD_CLIENT_ID, code);
  useAuth(auth);
  expect((await mcpCaller(bearerRequest(access_token)))?.clientId).toBe(CIMD_CLIENT_ID);
});

test("a metadata-document chat that does not ask for offline_access still stays connected", async () => {
  const { auth } = makeAuth();
  // Already signed in: the very first authorize, before the provider has stored the chat.
  const cookie = await signInForCookie(auth);
  const url = authorizeUrl(CIMD_CLIENT_ID, await s256(VERIFIER), "openid");
  const callback = new URL(await allow(auth, cookie, await auth.handler(new Request(url, { headers: { Cookie: cookie } }))));
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("no code");
  const { refresh_token } = await exchangeCode(auth, CIMD_CLIENT_ID, code);
  expect(refresh_token).toBeTruthy();
});

test("discovery advertises both ways a chat can introduce itself", async () => {
  const { auth } = makeAuth();
  const res = await auth.api.getOAuthServerConfig({ asResponse: false });
  expect(res.issuer).toBe("http://localhost:3000");
  expect(res.client_id_metadata_document_supported).toBe(true);
  expect(res.registration_endpoint).toBe("http://localhost:3000/api/auth/oauth2/register");
});

test("a chat the owner already allowed is not asked again", async () => {
  const { auth } = makeAuth();
  const { clientId } = await obtainTokens(auth);
  const cookie = await signInForCookie(auth);
  const again = await auth.handler(
    new Request(authorizeUrl(clientId, await s256(VERIFIER)), { headers: { Cookie: cookie } }),
  );
  expect(again.status).toBe(302);
  const callback = new URL(again.headers.get("Location") ?? "");
  expect(callback.origin + callback.pathname).toBe(REDIRECT_URI);
  expect(callback.searchParams.get("code")).toBeTruthy();
});

test("a chat that names no resource still gets a token for /mcp", async () => {
  const { auth } = makeAuth();
  const clientId = await registerClient(auth);
  const cookie = await signInForCookie(auth);
  const url = new URL(authorizeUrl(clientId, await s256(VERIFIER)));
  expect(url.searchParams.has("resource")).toBe(false);
  const callback = new URL(await allow(auth, cookie, await auth.handler(new Request(url, { headers: { Cookie: cookie } }))));
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("no code");
  const { access_token } = await exchangeCode(auth, clientId, code);
  useAuth(auth);
  expect(await ownerOf(bearerRequest(access_token))).toBeTruthy();
});

test("a chat that does not ask for offline_access still stays connected", async () => {
  const { auth } = makeAuth();
  // Registered with its own scope list and authorizing with less: the 1.6 plugin gave
  // such a chat a refresh token all the same, and it must keep getting one.
  const clientId = await registerClient(auth, { scope: "openid profile email" });
  const cookie = await signInForCookie(auth);
  const url = authorizeUrl(clientId, await s256(VERIFIER), "openid");
  const callback = new URL(await allow(auth, cookie, await auth.handler(new Request(url, { headers: { Cookie: cookie } }))));
  const code = callback.searchParams.get("code");
  if (!code) throw new Error("no code");
  const { refresh_token } = await exchangeCode(auth, clientId, code);
  expect(refresh_token).toBeTruthy();
});

test("a token signed for another audience is refused", async () => {
  const { auth } = makeAuth();
  useAuth(auth);
  const { token } = await auth.api.signJWT({
    body: { payload: { sub: "u1", azp: "chat", aud: "https://elsewhere.example/mcp" } },
  });
  expect(await ownerOf(bearerRequest(token))).toBeNull();
});

test("the refresh grant rotates the access token and the new one authenticates", async () => {
  const { auth } = makeAuth();
  const { refreshToken, clientId } = await obtainTokens(auth);

  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      }),
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { access_token: string };
  expect(body.access_token).toBeTruthy();

  useAuth(auth);
  expect(await ownerOf(bearerRequest(body.access_token))).toBeTruthy();
});

/** The account a request's bearer token acts for, or null when it acts for none. */
async function ownerOf(req: Request): Promise<string | null> {
  return (await mcpCaller(req))?.userId ?? null;
}

// --- the /mcp gate ------------------------------------------------------------

test("mcpCaller resolves the owner for a live token and rejects garbage", async () => {
  const { auth, table } = makeAuth();
  const { accessToken } = await obtainTokens(auth);
  useAuth(auth);

  expect(await ownerOf(bearerRequest(accessToken))).toBe(firstUserId(table));

  expect(await ownerOf(bearerRequest("garbage-token"))).toBeNull();
  expect(await ownerOf(bearerRequest(null))).toBeNull();
});

test("an expired access token no longer authenticates (access expires)", async () => {
  const { auth } = makeAuth();
  useAuth(auth);
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub: "u1",
        azp: "chat",
        aud: "http://localhost:3000/mcp",
        exp: Math.floor(Date.now() / 1000) - 10,
      },
    },
  });
  expect(await ownerOf(bearerRequest(token))).toBeNull();
});

test("the 401 tells the chat where to (re)start the OAuth flow", async () => {
  const res = mcpUnauthorized();
  expect(res.status).toBe(401);
  const header = res.headers.get("WWW-Authenticate") ?? "";
  expect(header).toContain("Bearer");
  expect(header).toContain(
    'resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource"',
  );
});

test("the resource metadata names the MCP endpoint, path included", async () => {
  // RFC 9728: a client compares `resource` with the address it was given, and the store
  // reviews check it; the origin alone is not the resource a chat connects to.
  const { auth } = makeAuth();
  const res = await auth.handler(
    new Request("http://localhost:3000/.well-known/oauth-protected-resource"),
  );
  const doc: unknown = await res.json();
  if (typeof doc !== "object" || doc === null || !("resource" in doc) || !("authorization_servers" in doc)) {
    throw new Error("resource metadata lacks its fields");
  }
  expect(doc.resource).toBe("http://localhost:3000/mcp");
  expect(doc.authorization_servers).toEqual(["http://localhost:3000"]);
});
