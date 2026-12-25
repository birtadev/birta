// The way in that needs no mailbox: a password issued to an existing
// account from outside the product. What is checked here is the whole of what the
// product promises about it — that it opens the same account the code opens, that
// every way the pair can fail says the same thing, that the tries are counted by
// address with the code's own numbers, and that the product offers nowhere to set one
// up, change it or get it back.

import "./helpers/open-sign-up";

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { hashPassword } from "better-auth/crypto";

import * as emailReal from "../lib/email";

// Capture codes instead of delivering them; this file's subject is the password, but
// the account it belongs to is still born from a code.
let sentOtps: Array<{ email: string; otp: string }> = [];
mock.module("@/lib/email", () => ({
  sendOtpEmail: async (email: string, otp: string): Promise<void> => {
    sentOtps.push({ email, otp });
  },
}));

// Imported after the mock so the auth options close over the captured sender.
import { buildAuthOptions, type Auth } from "../lib/auth";
import { CLOSED_PASSWORD_PATHS } from "../lib/auth-routes";

import { makeEnvHelpers } from "./helpers/env";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";

import { setTestDb } from "../lib/db";
import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

// The account's own hooks write beside the auth store — a new account redeems its
// invitations — and the throttles count there too, so every test gets a
// database of its own: a shared one would carry one test's spent tries into the next.
let hookDb: TestDb;
beforeEach(async () => {
  hookDb = await makeTestDb();
  setTestDb(hookDb);
});
afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(hookDb);
});

const ORIGIN = "https://instance.example";
const EMAIL = "owner@example.com";
const PASSWORD = "issued-to-the-reviewer";
const ALLOWED_ATTEMPTS = 3;
const COOLDOWN_SECONDS = 60;

const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: ORIGIN,
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  // The password step is allowed exactly what the code step is allowed;
  // a small number here keeps the exhaustion test short.
  AUTH_OTP_ALLOWED_ATTEMPTS: String(ALLOWED_ATTEMPTS),
  AUTH_OTP_RESEND_WINDOW_SECONDS: String(COOLDOWN_SECONDS),
  AUTH_OTP_RESEND_MAX: "20",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
  LOG_LEVEL: "error",
  SMTP_URL: "",
  EMAIL_FROM: "Birta <no-reply@example.com>",
  EMAIL_SEND_MAX_ATTEMPTS: "3",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  GOOGLE_SIGNIN_ENABLED: "false",
  GITHUB_SIGNIN_ENABLED: "false",
  OAUTH_SIGNIN_ENABLED: "false",
  GOOGLE_SIGNIN_CLIENT_ID: "",
  GOOGLE_SIGNIN_CLIENT_SECRET: "",
};

const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

let savedEnv: Map<string, string | undefined>;
beforeEach(() => {
  savedEnv = applyEnv(VALID_ENV);
  sentOtps = [];
});
afterEach(() => restoreEnv(savedEnv));
afterAll(() => {
  mock.module("@/lib/email", () => ({ ...emailReal }));
});

// --- a stack with one account on it -------------------------------------------

/** The memory adapter's tables, which it reads by name — hence the index signature. */
interface Store {
  [table: string]: Array<Record<string, unknown>>;
  user: Array<Record<string, unknown>>;
  session: Array<Record<string, unknown>>;
  account: Array<Record<string, unknown>>;
  verification: Array<Record<string, unknown>>;
}

function makeStore(): Store {
  return { user: [], session: [], account: [], verification: [], jwks: [] };
}

function makeAuth(store: Store): Auth {
  return betterAuth(buildAuthOptions(memoryAdapter(store)));
}

/** An account, born the only way accounts are born without Google: a confirmed code. */
async function seedAccount(auth: Auth, email = EMAIL): Promise<string> {
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const res = await auth.api.signInEmailOTP({ body: { email, otp: "000000" } });
  return res.user.id;
}

/**
 * Issue a password the way the operator script does — a raw credential row carrying
 * Better Auth's own hash — so this test covers the same handover, without docker.
 */
async function issuePassword(
  store: Store,
  userId: string,
  password = PASSWORD,
): Promise<void> {
  store.account.push({
    id: crypto.randomUUID(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: await hashPassword(password),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

/** Withdraw it again, the way `make set-password clear=1` does. */
function withdrawPassword(store: Store, userId: string): void {
  store.account = store.account.filter(
    (row) => !(row.userId === userId && row.providerId === "credential"),
  );
}

// Better Auth's built-in limiter keys on the client IP, and this file is about the
// per-address count, so every request gets an IP of its own unless a test is about
// what one IP may do.
let nextIp = 0;
function freshIp(): string {
  nextIp += 1;
  return `10.61.${Math.floor(nextIp / 250)}.${nextIp % 250}`;
}

function signInRequest(
  email: string,
  password: string,
  ip: string,
  language = "en",
): Request {
  return new Request(`${ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: ORIGIN,
      "accept-language": language,
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({ email, password }),
  });
}

/** Status and message of a refusal, which is all the owner is ever told apart. */
async function refusal(auth: Auth, email: string, password: string, ip = freshIp()) {
  const res = await auth.handler(signInRequest(email, password, ip));
  const body: unknown = await res.json();
  return { status: res.status, body: JSON.stringify(body) };
}

/** The account id a successful sign-in reports, without asserting the body's shape. */
function signedInUserId(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("user" in body)) return null;
  const user: unknown = body.user;
  if (typeof user !== "object" || user === null || !("id" in user)) return null;
  return typeof user.id === "string" ? user.id : null;
}

/** A sign-in the way the browser does one, so every hook on the path runs. */
async function signIn(
  auth: Auth,
  email: string,
  password: string,
  language = "en",
): Promise<{ status: number; userId: string | null }> {
  const res = await auth.handler(signInRequest(email, password, freshIp(), language));
  return { status: res.status, userId: signedInUserId(await res.json()) };
}

// --- the way in ----------------------------------------------------------------

test("the issued pair opens the same account the code opens", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  const res = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
  expect(res.user.id).toBe(userId);
  expect(res.user.email).toBe(EMAIL);
  expect(res.token).toBeTruthy();
});

test("a password adds a way in without taking the others away", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  const byCode = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp: "000000" } });
  expect(byCode.user.id).toBe(userId);
});

test("signing in again with the same pair simply opens another session", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  const first = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
  const second = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
  expect(second.user.id).toBe(userId);
  expect(second.token).not.toBe(first.token);
  // Two devices, two sessions, neither in the other's way.
  expect(store.session.filter((row) => row.userId === userId)).toHaveLength(3);
});

// --- the one refusal ------------------------------------------------------------

test("every way the pair can fail is refused in exactly the same words", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const withPassword = await seedAccount(auth);
  await issuePassword(store, withPassword);
  await seedAccount(auth, "no-password@example.com");

  const wrongPassword = await refusal(auth, EMAIL, "not-the-password");
  const noPassword = await refusal(auth, "no-password@example.com", PASSWORD);
  const noAccount = await refusal(auth, "nobody@example.com", PASSWORD);

  expect(wrongPassword.status).toBe(401);
  expect(noPassword).toEqual(wrongPassword);
  expect(noAccount).toEqual(wrongPassword);
});

test("a withdrawn password closes that way in and leaves the account alone", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);
  await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });

  withdrawPassword(store, userId);
  expect((await refusal(auth, EMAIL, PASSWORD)).status).toBe(401);
  // Sessions opened before it was withdrawn are not the password; they stay open.
  expect(store.session.filter((row) => row.userId === userId).length).toBeGreaterThan(0);

  await issuePassword(store, userId);
  const again = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
  expect(again.user.id).toBe(userId);
});

// --- the tries, counted by address ----------------------------------------------

test("wrong tries run out by address and the refusal says how long to wait", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS; attempt += 1) {
    // A different client IP every time: what is counted is the address, and the
    // built-in limiter keys on a header anyone can write.
    expect((await refusal(auth, EMAIL, "wrong")).status).toBe(401);
  }

  const exhausted = await auth.handler(signInRequest(EMAIL, PASSWORD, freshIp()));
  expect(exhausted.status).toBe(429);
  expect(Number(exhausted.headers.get("X-Retry-After"))).toBeGreaterThan(0);
  expect(Number(exhausted.headers.get("X-Retry-After"))).toBeLessThanOrEqual(COOLDOWN_SECONDS);
  const body: unknown = await exhausted.json();
  expect(body).toMatchObject({ retryAfter: expect.any(Number) });
});

test("another address is not held back by one that ran out", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const first = await seedAccount(auth);
  await issuePassword(store, first);
  const second = await seedAccount(auth, "second@example.com");
  await issuePassword(store, second);

  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS; attempt += 1) {
    await refusal(auth, EMAIL, "wrong");
  }
  expect((await refusal(auth, EMAIL, PASSWORD)).status).toBe(429);

  const other = await signIn(auth, "second@example.com", PASSWORD);
  expect(other.status).toBe(200);
  expect(other.userId).toBe(second);
});

test("a try that works clears the streak behind it", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS - 1; attempt += 1) {
    await refusal(auth, EMAIL, "wrong");
  }
  expect((await signIn(auth, EMAIL, PASSWORD)).status).toBe(200);

  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS - 1; attempt += 1) {
    expect((await refusal(auth, EMAIL, "wrong")).status).toBe(401);
  }
  const still = await signIn(auth, EMAIL, PASSWORD);
  expect(still.userId).toBe(userId);
});

test("only a wrong pair spends the budget — a refused request is not a wrong pair", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  // Two ways to be refused without ever naming a password: an origin the stack does
  // not trust, and a body with no password in it. Both end inside the endpoint, so
  // the after-hook sees them — and neither may cost the owner a try, or anyone who
  // knows an address could lock it without guessing.
  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS + 2; attempt += 1) {
    const foreign = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "https://evil.example",
          "x-forwarded-for": freshIp(),
        },
        body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
      }),
    );
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    const malformed = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: ORIGIN,
          "x-forwarded-for": freshIp(),
        },
        body: JSON.stringify({ email: EMAIL }),
      }),
    );
    expect(malformed.status).toBeGreaterThanOrEqual(400);
  }

  const res = await signIn(auth, EMAIL, PASSWORD);
  expect({ status: res.status, userId: res.userId }).toEqual({ status: 200, userId });
});

test("running out of password tries does not hold back a request for a code", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  for (let attempt = 0; attempt < ALLOWED_ATTEMPTS; attempt += 1) {
    await refusal(auth, EMAIL, "wrong");
  }
  expect((await refusal(auth, EMAIL, PASSWORD)).status).toBe(429);

  sentOtps = [];
  await auth.api.sendVerificationOTP({ body: { email: EMAIL, type: "sign-in" } });
  expect(sentOtps).toHaveLength(1);
  const byCode = await auth.api.signInEmailOTP({ body: { email: EMAIL, otp: "000000" } });
  expect(byCode.user.id).toBe(userId);
});

// --- nowhere to set one up, change it or get it back ----------------------------

test("the product offers no door to set up, change or recover a password", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  // Each door is knocked on with the method it actually answers: a POST at a route
  // declared GET would 404 on the method alone, which says nothing about whether the
  // door is shut. /reset-password/:token is exactly that route, and it is the one
  // that matters most — it takes a browser, not a script, into a reset flow.
  const methodsByPath = new Map(mountedRoutes(auth).map((route) => [route.path, route.methods]));
  for (const path of CLOSED_PASSWORD_PATHS) {
    const methods = methodsByPath.get(path) ?? [];
    expect({ path, mounted: methods.length > 0 }).toEqual({ path, mounted: true });
    for (const method of methods) {
      // The parameterised one is a route pattern; knock on a concrete address of it.
      const address = path.replace(":token", "any-token");
      const withBody = method !== "GET" && method !== "HEAD";
      const res = await auth.handler(
        new Request(`${ORIGIN}/api/auth${address}`, {
          method,
          headers: withBody
            ? { "Content-Type": "application/json", origin: ORIGIN }
            : { origin: ORIGIN },
          body: withBody
            ? JSON.stringify({
                email: EMAIL,
                otp: "000000",
                password: PASSWORD,
                newPassword: "something-else-entirely",
                currentPassword: PASSWORD,
              })
            : undefined,
        }),
      );
      expect({ path, method, status: res.status }).toEqual({ path, method, status: 404 });
    }
  }

  // And the pair that was issued still works, so the doors were closed, not the way in.
  const res = await auth.api.signInEmail({ body: { email: EMAIL, password: PASSWORD } });
  expect(res.user.id).toBe(userId);
});

/**
 * A mounted endpoint, as Better Auth hands it to `auth.api`. Only two things matter
 * here: where it answers, and whether it answers over HTTP at all.
 */
function mountedRoutes(auth: Auth): Array<{ path: string; overHttp: boolean; methods: string[] }> {
  const routes: Array<{ path: string; overHttp: boolean; methods: string[] }> = [];
  for (const endpoint of Object.values(auth.api)) {
    const described: unknown = endpoint;
    if (typeof described !== "function" || !("path" in described)) continue;
    const path: unknown = described.path;
    if (typeof path !== "string") continue;
    routes.push({
      path,
      overHttp: endpointScope(described) !== "server",
      methods: endpointMethods(described),
    });
  }
  return routes;
}

/** The HTTP methods an endpoint answers on; a knock with any other 404s by itself. */
function endpointMethods(endpoint: object): string[] {
  if (!("options" in endpoint)) return [];
  const options: unknown = endpoint.options;
  if (typeof options !== "object" || options === null || !("method" in options)) return [];
  const method: unknown = options.method;
  // "*" means the endpoint takes anything; POST is the one every closed door is asked.
  if (typeof method === "string") return method === "*" ? ["POST"] : [method];
  if (Array.isArray(method)) return method.filter((one): one is string => typeof one === "string");
  return [];
}

/** An endpoint declared `scope: "server"` is not routed over HTTP at all. */
function endpointScope(endpoint: object): string | null {
  if (!("options" in endpoint)) return null;
  const options: unknown = endpoint.options;
  if (typeof options !== "object" || options === null || !("metadata" in options)) return null;
  const metadata: unknown = options.metadata;
  if (typeof metadata !== "object" || metadata === null || !("scope" in metadata)) return null;
  return typeof metadata.scope === "string" ? metadata.scope : null;
}

test("an upgrade that opens a new password door fails here instead of in the product", async () => {
  // The closed list is written against the routes the installed version mounts. A
  // Better Auth upgrade that adds another one would otherwise publish it silently —
  // and a password surface is exactly what this feature promises does not exist.
  const auth = makeAuth(makeStore());
  const open = mountedRoutes(auth)
    .filter((route) => route.overHttp)
    .filter((route) => /password|sign-up/.test(route.path))
    .map((route) => route.path)
    .filter((path) => !CLOSED_PASSWORD_PATHS.has(path))
    // The one way in a password is meant to be used.
    .filter((path) => path !== "/sign-in/email");

  expect(open).toEqual([]);
});

// --- what a sign-in leaves behind ------------------------------------------------

test("the browser's language is written on a password sign-in, like on a code", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  const res = await signIn(auth, EMAIL, PASSWORD, "en-GB,en;q=0.9");
  expect(res.status).toBe(200);
  const row = store.user.find((user) => user.id === userId);
  expect(row?.locale).toBe("en");
});

test("a password sign-in is reported as one, and does not register anybody", async () => {
  const store = makeStore();
  const auth = makeAuth(store);
  const userId = await seedAccount(auth);
  await issuePassword(store, userId);

  let recorder: EventRecorder | undefined;
  try {
    recorder = startEventRecorder();
    expect((await signIn(auth, EMAIL, PASSWORD)).status).toBe(200);
    expect(recorder.names()).toEqual(["account_signed_in"]);
    expect(recorder.only("account_signed_in").properties).toMatchObject({
      method: "password",
      surface: "panel",
    });
  } finally {
    recorder?.stop();
  }
});
