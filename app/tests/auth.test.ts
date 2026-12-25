import "./helpers/open-sign-up";

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";

import * as emailReal from "../lib/email";

// Capture codes "sent" by the auth instance instead of hitting the real stub.
// `failSend` lets a test simulate a delivery failure (provider down).
let sentOtps: Array<{ email: string; otp: string; locale: string }> = [];
let failSend = false;
mock.module("@/lib/email", () => ({
  // The locale is captured too: the code email goes out before there is an account to
  // ask, so it has to follow the browser the sign-in was started from.
  sendOtpEmail: async (email: string, otp: string, locale: string): Promise<void> => {
    if (failSend) throw new Error("provider down");
    sentOtps.push({ email, otp, locale });
  },
}));

// Import after the mock so the auth options close over the captured sender.
import { buildAuthOptions, type Auth } from "../lib/auth";

import { setTestDb } from "../lib/db";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

// --- env helpers --------------------------------------------------------------

const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  // Required by getConfig(); never connected to (the tests run on the memory adapter).
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  // Disabled by default; the dev-stack test enables it explicitly.
  AUTH_FIXED_OTP: "",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: "http://localhost:3000",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "1",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  LOG_LEVEL: "error",
  // buildAuthOptions validates the mail config too (fail-fast); mock delivery
  // keeps these tests off the network. The real sender is mocked above anyway.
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
};
const ENV_KEYS = Object.keys(VALID_ENV);

const { applyEnv, restoreEnv } = makeEnvHelpers(ENV_KEYS);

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
  failSend = false;
});
afterEach(() => {
  restoreEnv(savedEnv);
});
afterAll(() => {
  // Restore the real module so the mocked sender doesn't leak into other files.
  mock.module("@/lib/email", () => ({ ...emailReal }));
});

// --- auth instance helpers ----------------------------------------------------

/** Fresh auth over an empty in-memory DB; the memory adapter needs pre-seeded tables. */
function makeAuth(): Auth {
  return betterAuth(
    buildAuthOptions(memoryAdapter({ user: [], session: [], account: [], verification: [], jwks: [] })),
  );
}

function lastOtp(): string {
  const last = sentOtps.at(-1);
  if (!last) throw new Error("no OTP was sent");
  return last.otp;
}

/** Pulls the error code Better Auth attaches to thrown APIErrors, without assertions. */
function apiErrorCode(e: unknown): string | null {
  if (typeof e !== "object" || e === null || !("body" in e)) return null;
  const body: unknown = e.body;
  if (typeof body !== "object" || body === null || !("code" in body)) return null;
  const code: unknown = body.code;
  return typeof code === "string" ? code : null;
}

async function signInError(auth: Auth, email: string, otp: string): Promise<string | null> {
  try {
    await auth.api.signInEmailOTP({ body: { email, otp } });
    return null;
  } catch (e: unknown) {
    return apiErrorCode(e) ?? "UNKNOWN";
  }
}

const EMAIL = "owner@example.com";

function sendRequest(email: string, ip: string): Request {
  return new Request("http://localhost:3000/api/auth/email-otp/send-verification-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ email, type: "sign-in" }),
  });
}

// --- OTP lifecycle ------------------------------------------------------------

test("a stack with AUTH_FIXED_OTP signs in with 000000 and auto-creates the account", async () => {
  applyEnv({ AUTH_FIXED_OTP: "000000" });
  const auth = makeAuth();

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  expect(lastOtp()).toBe("000000");

  const res = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp: "000000" } });
  expect(res.token).toBeTruthy();
  expect(res.user.email).toBe(EMAIL);
});

test("a production deployment refuses to start with a fixed code configured", () => {
  applyEnv({ APP_ENV: "production", AUTH_FIXED_OTP: "000000" });
  expect(() => makeAuth()).toThrow(/AUTH_FIXED_OTP/);
});

test("with the fixed code disabled a random code is generated and 000000 never verifies", async () => {
  applyEnv({ NODE_ENV: "production", AUTH_FIXED_OTP: "" });
  const auth = makeAuth();

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const otp = lastOtp();
  expect(otp).not.toBe("000000");
  expect(otp).toMatch(/^\d{6}$/);

  expect(await signInError(auth, EMAIL, "000000")).toBe("INVALID_OTP");

  const res = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp } });
  expect(res.user.email).toBe(EMAIL);
});

test("an expired code is rejected", async () => {
  applyEnv({ AUTH_OTP_TTL_SECONDS: "1" });
  const auth = makeAuth();

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const otp = lastOtp();
  await Bun.sleep(1100);

  expect(await signInError(auth, EMAIL, otp)).toBe("OTP_EXPIRED");
});

test("exceeding the attempt limit voids the code even when it is finally correct", async () => {
  applyEnv({ AUTH_OTP_ALLOWED_ATTEMPTS: "2" });
  const auth = makeAuth();

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const otp = lastOtp();

  expect(await signInError(auth, EMAIL, "999999")).toBe("INVALID_OTP");
  expect(await signInError(auth, EMAIL, "999999")).toBe("INVALID_OTP");
  expect(await signInError(auth, EMAIL, otp)).toBe("TOO_MANY_ATTEMPTS");
});

test("requesting a new code invalidates the previous one", async () => {
  // Two sends to one address within the window — allow them past the resend guard.
  applyEnv({ AUTH_OTP_RESEND_MAX: "2" });
  const auth = makeAuth();

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const first = lastOtp();
  // The lookup takes the newest code by createdAt; keep the two sends in
  // distinct milliseconds so the ordering is deterministic.
  await Bun.sleep(5);
  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const second = lastOtp();

  expect(await signInError(auth, EMAIL, first)).not.toBeNull();
  const res = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp: second } });
  expect(res.user.email).toBe(EMAIL);
});

// --- sessions over the HTTP handler --------------------------------------------

/** Drives sign-in through the HTTP handler and returns the session cookie pair. */
async function signInForCookie(auth: Auth): Promise<string> {
  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: EMAIL, otp: lastOtp() }),
    }),
  );
  expect(res.status).toBe(200);
  const setCookie = res.headers.getSetCookie().find((c) => c.includes("session_token"));
  if (!setCookie) throw new Error("session cookie was not set");
  return setCookie.split(";")[0];
}

async function getSessionEmail(auth: Auth, cookie: string): Promise<string | null> {
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/get-session", { headers: { Cookie: cookie } }),
  );
  const body: unknown = await res.json();
  if (typeof body !== "object" || body === null || !("user" in body)) return null;
  const user: unknown = body.user;
  if (typeof user !== "object" || user === null || !("email" in user)) return null;
  return typeof user.email === "string" ? user.email : null;
}

test("sign-in sets a session cookie that authenticates further requests", async () => {
  const auth = makeAuth();
  const cookie = await signInForCookie(auth);
  expect(await getSessionEmail(auth, cookie)).toBe(EMAIL);
});

test("sign-out revokes the session: the old cookie no longer authenticates", async () => {
  const auth = makeAuth();
  const cookie = await signInForCookie(auth);

  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-out", {
      method: "POST",
      // Cookie-bearing POSTs must carry a trusted Origin (CSRF check).
      headers: { "Content-Type": "application/json", Cookie: cookie, Origin: "http://localhost:3000" },
      body: "{}",
    }),
  );
  expect(res.status).toBe(200);
  expect(await getSessionEmail(auth, cookie)).toBeNull();
});

// --- origin checks ---------------------------------------------------------------

test("POSTs from an extra trusted origin pass, unknown origins are rejected", async () => {
  applyEnv({ AUTH_TRUSTED_ORIGINS: "https://app.birta.orb.local" });
  const auth = makeAuth();

  // The origin check guards cookie-bearing requests only (CSRF), so send a cookie;
  // distinct client IPs keep the resend rate limit from preempting the check.
  function sendWithOrigin(origin: string, ip: string): Request {
    return new Request("http://localhost:3000/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: "any=1",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ email: EMAIL, type: "sign-in" }),
    });
  }

  const trusted = await auth.handler(sendWithOrigin("https://app.birta.orb.local", "10.1.0.1"));
  expect(trusted.status).toBe(200);

  const unknown = await auth.handler(sendWithOrigin("https://evil.example.com", "10.1.0.2"));
  expect(unknown.status).toBe(403);
});

// --- resend frequency ----------------------------------------------------------

test("a second send within the window is rate limited and says when to retry", async () => {
  // auth.api.* bypasses rate limiting, so this must go through the HTTP handler.
  const auth = makeAuth();

  const first = await auth.handler(sendRequest(EMAIL, "10.0.0.1"));
  expect(first.status).toBe(200);

  const second = await auth.handler(sendRequest(EMAIL, "10.0.0.1"));
  expect(second.status).toBe(429);
  const retryAfter = Number(second.headers.get("X-Retry-After"));
  expect(retryAfter).toBeGreaterThan(0);
});

// --- delivery failure ----------------------------------------------------------

test("a failed delivery surfaces as an error, not a silent success", async () => {
  // Better Auth swallows a throw from the send callback (the endpoint returns
  // 200); the delivery guard must turn that into a visible error so the owner
  // is not left waiting for a code that never arrives.
  failSend = true;
  const auth = makeAuth();

  const res = await auth.handler(sendRequest("delivery-fail@example.com", "10.4.0.1"));
  expect(res.status).toBe(500);
  const body: unknown = await res.json();
  expect(JSON.stringify(body)).toContain("could not send the code");
  expect(sentOtps).toHaveLength(0);
});

test("rotating x-forwarded-for does not bypass the per-email resend limit", async () => {
  const auth = makeAuth();

  // The IP limiter's store is module-global in Better Auth, so it survives
  // across test-local auth instances — use IPs no other test touches.
  const first = await auth.handler(sendRequest(EMAIL, "10.0.2.1"));
  expect(first.status).toBe(200);

  // A spoofed client IP gets a fresh rate-limit bucket, but the per-email
  // guard still refuses the resend — and the original code stays valid.
  const spoofed = await auth.handler(sendRequest(EMAIL, "10.0.2.2"));
  expect(spoofed.status).toBe(429);
  expect(sentOtps).toHaveLength(1);

  const res = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp: lastOtp() } });
  expect(res.user.email).toBe(EMAIL);
});

test("behind Fly the client address is Fly's header: a rotated x-forwarded-for is the same client", async () => {
  applyEnv({ AUTH_CLIENT_IP_HEADER: "fly-client-ip" });
  /** A code request from one real client that claims a new forwarded address each time. */
  const from = (email: string, flyIp: string, forwarded: string): Request =>
    new Request("http://localhost:3000/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json", "fly-client-ip": flyIp, "x-forwarded-for": forwarded },
      body: JSON.stringify({ email, type: "sign-in" }),
    });

  expect((await makeAuth().handler(from("a@example.com", "198.51.100.7", "10.9.0.1"))).status).toBe(200);
  // Another address, another forwarded claim, a fresh auth instance (another machine):
  // still the same client to the per-IP rule, which counts in the shared database.
  expect((await makeAuth().handler(from("b@example.com", "198.51.100.7", "10.9.0.2"))).status).toBe(429);
  // A different real client is not held by it.
  expect((await makeAuth().handler(from("c@example.com", "198.51.100.8", "10.9.0.2"))).status).toBe(200);
});

// --- the account's language -----------------------------------------

/** The language stored on the one account in a memory store, or null. */
function storedLocale(store: { user: unknown[] }): string | null {
  const row: unknown = store.user[0];
  if (typeof row !== "object" || row === null || !("locale" in row)) return null;
  return typeof row.locale === "string" ? row.locale : null;
}

/** Sign in through the HTTP handler with a browser that asks for `language`. */
async function signInWithBrowser(
  auth: Auth,
  email: string,
  language: string,
  ip: string,
): Promise<void> {
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const res = await auth.handler(
    new Request("http://localhost:3000/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": language,
        // Its own address per sign-in: the built-in limiter keys on the client IP,
        // and these tests are not about it.
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ email, otp: lastOtp() }),
    }),
  );
  expect(res.status).toBe(200);
}

// A code per sign-in, and these tests sign in twice: the resend rule (one send per
// window) is not what they are about.
const LANGUAGE_ENV = { AUTH_FIXED_OTP: "000000", AUTH_OTP_RESEND_MAX: "10" };

test("a browser asking for a language we do not have signs in as English", async () => {
  applyEnv(LANGUAGE_ENV);
  const store = { user: [], session: [], account: [], verification: [], jwks: [] };
  const auth = betterAuth(buildAuthOptions(memoryAdapter(store)));

  await signInWithBrowser(auth, "de-owner@example.com", "de-DE,de;q=0.9", "10.9.0.4");
  expect(storedLocale(store)).toBe("en");
});

/** Ask for a code the way the sign-in form does, from a browser with a language. */
async function requestCode(auth: Auth, email: string, language: string, ip: string): Promise<Response> {
  return auth.handler(
    new Request("http://localhost:3000/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": language,
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ email, type: "sign-in" }),
    }),
  );
}

test("the code email carries a language, English where the browser names none we have", async () => {
  // It leaves before there is an account to ask, so the browser is all there is to
  // go on — and the page that asked for it is in that same language.
  applyEnv(LANGUAGE_ENV);
  const auth = betterAuth(
    buildAuthOptions(memoryAdapter({ user: [], session: [], account: [], verification: [], jwks: [] })),
  );

  expect((await requestCode(auth, "en-code@example.com", "en-US,en;q=0.9", "10.9.0.6")).status).toBe(200);
  expect(sentOtps.at(-1)?.locale).toBe("en");

  // A browser that says nothing, or names a language we do not carry, reads as English
  // rather than holding up the one email standing between an owner and their account.
  expect((await requestCode(auth, "de-code@example.com", "de-DE,de;q=0.9", "10.9.0.7")).status).toBe(200);
  expect(sentOtps.at(-1)?.locale).toBe("en");
});
