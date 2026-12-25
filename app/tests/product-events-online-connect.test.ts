import "./helpers/open-sign-up";

import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import * as authReal from "../lib/auth";

// Snapshotted before anything mocks the module, so the mock can be undone (restoring
// from the live namespace would re-register the active mock instead).
const realAuth = { ...authReal };

import { buildAuthOptions, type Auth } from "../lib/auth";
import { setTestDb } from "@/lib/db";

import { makeEnvHelpers } from "./helpers/env";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

// The online connection is the one event read off a response rather than reported by
// the code that performs the action: a chat holds a code either from the consent
// answer (its first connection) or straight from authorize (a chat the owner already
// allowed), and Better Auth's authorize finishes by throwing its redirect, which no
// hook of ours can see. That makes the shape of both answers load-bearing — so this
// runs the real plugin end to end through our route. If a future Better Auth answers
// differently, this fails instead of the consent step or the event quietly vanishing.
const ORIGIN = "https://instance.example";
const CALLBACK = "https://chat.example/callback";
const CLIENT_ID = "chat-client-1";

const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: ORIGIN,
  SITE_BASE_DOMAIN: "pages.example",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "20",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  LOG_LEVEL: "error",
  // The sign-in email names the edition's brand, so the mock sender needs these.
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "SP Krou Tech",
  COMPANY_CONTACT_EMAIL: "hello@instance.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  SMTP_URL: "",
  EMAIL_FROM: "Birta <no-reply@example.com>",
  EMAIL_SEND_MAX_ATTEMPTS: "3",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  // Required like every other setting: a stack answers whether Google is a way in.
  GOOGLE_SIGNIN_ENABLED: "false",
  GITHUB_SIGNIN_ENABLED: "false",
  OAUTH_SIGNIN_ENABLED: "false",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let savedEnv: Map<string, string | undefined>;
let db: TestDb;
let recorder: EventRecorder;

beforeEach(async () => {
  savedEnv = applyEnv(VALID_ENV);
  // Auth runs on the memory adapter; the "has this owner connected before" lookup
  // reads the real tables, so both stores are in play.
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "owner@example.com");
  recorder = startEventRecorder();
});

afterEach(async () => {
  recorder.stop();
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(savedEnv);
  mock.module("@/lib/auth", () => ({ ...realAuth }));
});

/** A real auth instance with one chat already registered as an OAuth client. */
function makeAuth(): Auth {
  const now = new Date();
  return betterAuth(
    buildAuthOptions(
      memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        jwks: [],
        oauthClient: [
          {
            id: "app-1",
            clientId: CLIENT_ID,
            name: "A chat",
            redirectUris: [CALLBACK],
            tokenEndpointAuthMethod: "none",
            disabled: false,
            createdAt: now,
            updatedAt: now,
          },
        ],
        oauthResource: [],
        oauthClientResource: [],
        oauthRefreshToken: [],
        oauthAccessToken: [],
        oauthConsent: [],
        oauthClientAssertion: [],
      }),
    ),
  );
}

// Better Auth's IP rate-limit store is module-global and would throttle repeated
// sign-ins across tests; give every sign-in its own client IP.
let nextIp = 0;

/** Sign in the way the login page does, and hand back the session cookie. */
async function signIn(auth: Auth): Promise<string> {
  await auth.api.sendVerificationOTP({ body: { email: "owner@example.com", type: "sign-in" } });
  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/email-otp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-forwarded-for": `10.8.0.${++nextIp}`,
      },
      body: JSON.stringify({ email: "owner@example.com", otp: "000000" }),
    }),
  );
  expect(res.status).toBe(200);
  const cookies = res.headers.getSetCookie().map((value) => value.split(";", 1)[0]);
  expect(cookies.length).toBeGreaterThan(0);
  return cookies.join("; ");
}

/** The chat's authorize navigation, through the route that carries the reporting. */
async function authorize(cookie: string | null): Promise<Response> {
  mock.module("@/lib/auth", () => ({ ...realAuth, getAuth: () => auth }));
  const { GET } = await import("../app/api/auth/[...all]/route");
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: "code",
    redirect_uri: CALLBACK,
    state: "st-1",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
  });
  return GET(
    new Request(`${ORIGIN}/api/auth/oauth2/authorize?${query.toString()}`, {
      headers: cookie === null ? {} : { cookie },
    }),
  );
}

/** The owner's answer on the consent page, through the same route. */
async function answerConsent(cookie: string, oauthQuery: string, accept: boolean): Promise<string> {
  mock.module("@/lib/auth", () => ({ ...realAuth, getAuth: () => auth }));
  const { POST } = await import("../app/api/auth/[...all]/route");
  const res = await POST(
    new Request(`${ORIGIN}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie },
      body: JSON.stringify({ accept, oauth_query: oauthQuery }),
    }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { url: string };
  return body.url;
}

/** Where a redirect points, resolved against our origin. */
function locationOf(res: Response): URL {
  const location = res.headers.get("location");
  expect(location).not.toBeNull();
  return new URL(String(location), ORIGIN);
}

/** The signed query the consent page answers with, or a failure when authorize did not ask. */
function consentQuery(res: Response): string {
  const target = locationOf(res);
  if (target.pathname !== "/oauth/consent") throw new Error("authorize did not ask for consent");
  return target.searchParams.toString();
}

let auth: Auth;

test("a chat's first connection stops at the consent page, and nothing is connected yet", async () => {
  auth = makeAuth();
  const cookie = await signIn(auth);
  await recorder.quiet();
  recorder.events.length = 0;

  const res = await authorize(cookie);

  // The owner is shown what the chat will be able to do before any code exists.
  const target = locationOf(res);
  expect(target.pathname).toBe("/oauth/consent");
  expect(target.searchParams.get("client_id")).toBe(CLIENT_ID);
  expect(target.searchParams.get("sig")).toBeTruthy();
  expect(target.searchParams.get("code")).toBeNull();

  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("allowing the chat on the consent page hands it a code, and that is the connection", async () => {
  auth = makeAuth();
  const cookie = await signIn(auth);
  await recorder.quiet();
  recorder.events.length = 0;
  const oauthQuery = consentQuery(await authorize(cookie));

  const callback = new URL(await answerConsent(cookie, oauthQuery, true));

  expect(`${callback.origin}${callback.pathname}`).toBe(CALLBACK);
  expect(callback.searchParams.get("code")).toBeTruthy();
  // The chat's own state survives the detour, or it would refuse the code.
  expect(callback.searchParams.get("state")).toBe("st-1");

  await recorder.drain(1);
  expect(recorder.only("agent_connected").properties).toMatchObject({
    connect_kind: "online",
    first_connection: true,
    surface: "panel",
  });
});

test("denying the chat sends it back with no code and connects nothing", async () => {
  auth = makeAuth();
  const cookie = await signIn(auth);
  await recorder.quiet();
  recorder.events.length = 0;
  const oauthQuery = consentQuery(await authorize(cookie));

  const callback = new URL(await answerConsent(cookie, oauthQuery, false));

  expect(`${callback.origin}${callback.pathname}`).toBe(CALLBACK);
  expect(callback.searchParams.get("error")).toBe("access_denied");
  expect(callback.searchParams.get("code")).toBeNull();

  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("a chat the owner already allowed gets its code straight from authorize", async () => {
  auth = makeAuth();
  const cookie = await signIn(auth);
  await answerConsent(cookie, consentQuery(await authorize(cookie)), true);
  await recorder.drain(1);
  await recorder.quiet();
  recorder.events.length = 0;

  const res = await authorize(cookie);

  // Asked once per chat, not on every reconnect.
  const target = locationOf(res);
  expect(`${target.origin}${target.pathname}`).toBe(CALLBACK);
  expect(target.searchParams.get("code")).toBeTruthy();

  await recorder.drain(1);
  expect(recorder.only("agent_connected").properties).toMatchObject({ connect_kind: "online" });
});

test("an anonymous chat is sent to sign in first, with the consent step still ahead", async () => {
  auth = makeAuth();

  const res = await authorize(null);

  // No session: the provider sends the browser to the login page with the request
  // signed, which carries no code — so there is nothing to report.
  const target = locationOf(res);
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("code")).toBeNull();
  expect(target.searchParams.get("sig")).toBeTruthy();

  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("a consent request names its chat only while the provider's signature holds", async () => {
  auth = makeAuth();
  mock.module("@/lib/auth", () => ({ ...realAuth, getAuth: () => auth }));
  const cookie = await signIn(auth);
  const oauthQuery = consentQuery(await authorize(cookie));
  const { consentClient, consentTarget } = await import("@/lib/mcp/consent-code");

  // The consent page reads the chat from the signed query, never from a hand-made link.
  expect(await consentClient(oauthQuery)).toBe(CLIENT_ID);
  expect(await consentTarget(oauthQuery)).toEqual({
    clientId: CLIENT_ID,
    redirectHost: new URL(CALLBACK).host,
  });
  const forged = new URLSearchParams(oauthQuery);
  forged.set("client_id", "someone-else");
  expect(await consentClient(forged.toString())).toBeNull();
  expect(await consentClient(`client_id=${CLIENT_ID}`)).toBeNull();
});

test("a consent answer the plugin rejects connects nothing", async () => {
  auth = makeAuth();
  const cookie = await signIn(auth);
  await recorder.quiet();
  recorder.events.length = 0;
  mock.module("@/lib/auth", () => ({ ...realAuth, getAuth: () => auth }));
  const { POST } = await import("../app/api/auth/[...all]/route");

  const res = await POST(
    new Request(`${ORIGIN}/api/auth/oauth2/consent`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie },
      body: JSON.stringify({ accept: true, oauth_query: `client_id=${CLIENT_ID}&sig=made-up` }),
    }),
  );

  expect(res.ok).toBe(false);
  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});
