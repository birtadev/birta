// Google as a way into an account. Talking to Google itself is not
// something a test can do, so what is pinned here is everything on our side of the
// round trip: whether the provider is wired at all, that an address identifies an
// account rather than a provider, and that an address Google has not verified never
// becomes one.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

mock.module("@/lib/email", () => ({
  sendOtpEmail: async (): Promise<void> => {},
}));

import * as emailReal from "../lib/email";

// Imported after the mock so the auth options close over the captured sender.
import { buildAuthOptions } from "../lib/auth";
import { mayCreateAccount, signInMethodForPath, signInMethodOf } from "../lib/auth-routes";

import { makeEnvHelpers } from "./helpers/env";

const VALID_ENV: Record<string, string> = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "000000",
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
});
afterEach(() => restoreEnv(savedEnv));
afterAll(() => {
  mock.module("@/lib/email", () => ({ ...emailReal }));
});

/** The options a stack would run with, without a database behind them. */
function options() {
  return buildAuthOptions(undefined);
}

test("a stack without a Google client wires no Google provider at all", () => {
  expect(options().socialProviders?.google).toBeUndefined();
});

test("a stack with a client wires it", () => {
  applyEnv({
    GOOGLE_SIGNIN_ENABLED: "true",
    GOOGLE_SIGNIN_CLIENT_ID: "id.apps.googleusercontent.com",
    GOOGLE_SIGNIN_CLIENT_SECRET: "secret",
  });
  expect(options().socialProviders?.google).toMatchObject({
    clientId: "id.apps.googleusercontent.com",
    clientSecret: "secret",
  });
});

test("no provider is trusted blindly — a linked address has to be verified on both sides", () => {
  // Trusting Google here would turn "Google handed over an address it has not
  // verified" into a silent link onto somebody else's account.
  expect(options().account?.accountLinking).toMatchObject({
    enabled: true,
    trustedProviders: [],
  });
});

test("the wiring that enforces it is actually installed", () => {
  expect(options().databaseHooks?.user?.create?.before).toBeInstanceOf(Function);
});

// --- an address Google has not verified -----------------------------------------

const GOOGLE_CALLBACK = "/callback/:id";
// The browser round trip is not the only route a provider can open an account on:
// the endpoint that starts it also takes a ready id token and signs in on the spot.
const GOOGLE_DIRECT = "/sign-in/social";

test("Google may not open an account on an address it has not verified", () => {
  expect(mayCreateAccount(GOOGLE_CALLBACK, false)).toBe(false);
  // Google saying nothing about the address is not Google verifying it.
  expect(mayCreateAccount(GOOGLE_CALLBACK, undefined)).toBe(false);
});

test("a verified address opens one", () => {
  expect(mayCreateAccount(GOOGLE_CALLBACK, true)).toBe(true);
});

test("the rule holds on the id-token route too, not just the browser round trip", () => {
  expect(mayCreateAccount(GOOGLE_DIRECT, false)).toBe(false);
  expect(mayCreateAccount(GOOGLE_DIRECT, undefined)).toBe(false);
  expect(mayCreateAccount(GOOGLE_DIRECT, true)).toBe(true);
});

test("the rule is Google's alone — a confirmed code proves the address by itself", () => {
  expect(mayCreateAccount("/sign-in/email-otp", false)).toBe(true);
  expect(mayCreateAccount(undefined, false)).toBe(true);
});

// --- which way in a session was opened by ----------------------------------------

test("every way in is reported as itself, and nothing else is reported at all", () => {
  expect(signInMethodForPath("/sign-in/email-otp", undefined)).toBe("email_otp");
  expect(signInMethodForPath("/sign-in/email", undefined)).toBe("password");
  expect(signInMethodForPath(GOOGLE_CALLBACK, "google")).toBe("google");
  expect(signInMethodForPath(GOOGLE_CALLBACK, "github")).toBe("github");
  // Otherwise a session opened this way would emit no event and write no language.
  expect(signInMethodForPath(GOOGLE_DIRECT, "google")).toBe("google");
  expect(signInMethodForPath(GOOGLE_DIRECT, "github")).toBe("github");
  // A provider we never configure is not reported as one we do.
  expect(signInMethodForPath(GOOGLE_CALLBACK, "apple")).toBeNull();
  expect(signInMethodForPath("/get-session", "google")).toBeNull();
});

test("the hooks read the provider off the callback's id or the direct call's body", () => {
  expect(signInMethodOf({ path: GOOGLE_CALLBACK, params: { id: "github" } })).toBe("github");
  expect(signInMethodOf({ path: GOOGLE_DIRECT, body: { provider: "google" } })).toBe("google");
  expect(signInMethodOf({ path: "/sign-in/email-otp", body: { email: "a@b.c" } })).toBe("email_otp");
});
