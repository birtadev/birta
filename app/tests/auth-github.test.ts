// The pieces of GitHub sign-in that need no auth instance: which address
// identifies the account, the switch for the stack, the failure marker and the badge.

import { afterEach, expect, test } from "bun:test";

import { githubAccountId, primaryVerifiedEmail } from "../lib/auth-github";
import { lastSignInFromCookies, lastSignInFromCookieValue } from "../lib/auth-last-sign-in";
import { offeredSignInFailure, socialErrorReturnTo, socialSignInFailure } from "../lib/auth-sign-in-error";
import { getGitHubSignInConfig } from "../lib/config";
import { oauthResumeQuery } from "../lib/mcp/oauth-resume";

import { makeEnvHelpers } from "./helpers/env";

const { applyEnv, restoreEnv } = makeEnvHelpers([
  "GITHUB_SIGNIN_ENABLED",
  "GITHUB_SIGNIN_CLIENT_ID",
  "GITHUB_SIGNIN_CLIENT_SECRET",
]);

// Snapshotted once, before any test touches the vars, and put back after each.
const saved = applyEnv({});
afterEach(() => restoreEnv(saved));

// --- the address --------------------------------------------------------------------

test("the primary address identifies the account, only when GitHub verified it", () => {
  expect(
    primaryVerifiedEmail([
      { email: "public@example.com", primary: false, verified: true },
      { email: "primary@example.com", primary: true, verified: true },
    ]),
  ).toBe("primary@example.com");
  // Another verified address never stands in for an unverified primary.
  expect(
    primaryVerifiedEmail([
      { email: "other@example.com", primary: false, verified: true },
      { email: "primary@example.com", primary: true, verified: false },
    ]),
  ).toBeNull();
  expect(primaryVerifiedEmail([])).toBeNull();
});

test("a GitHub link is keyed by the address too, so a new address is a new lookup", () => {
  expect(githubAccountId(4242, "Owner@Example.com")).toBe("4242:owner@example.com");
  expect(githubAccountId(4242, "new@example.com")).not.toBe(githubAccountId(4242, "owner@example.com"));
  expect(githubAccountId("4242", null)).toBe("4242");
});

// --- the switch ---------------------------------------------------------------------

test("GitHub is off with the switch off or unset, and a mistyped switch is refused", () => {
  applyEnv({ GITHUB_SIGNIN_ENABLED: "false" });
  expect(getGitHubSignInConfig()).toBeNull();
  applyEnv({ GITHUB_SIGNIN_ENABLED: "" });
  expect(getGitHubSignInConfig()).toBeNull();
  applyEnv({ GITHUB_SIGNIN_ENABLED: "yes" });
  expect(() => getGitHubSignInConfig()).toThrow(/GITHUB_SIGNIN_ENABLED/);
});

test("half an OAuth app is refused, a whole one is handed over", () => {
  applyEnv({ GITHUB_SIGNIN_ENABLED: "true", GITHUB_SIGNIN_CLIENT_ID: "id", GITHUB_SIGNIN_CLIENT_SECRET: "" });
  expect(() => getGitHubSignInConfig()).toThrow(/GITHUB_SIGNIN_CLIENT_SECRET/);
  applyEnv({ GITHUB_SIGNIN_ENABLED: "true", GITHUB_SIGNIN_CLIENT_ID: "id", GITHUB_SIGNIN_CLIENT_SECRET: "s" });
  expect(getGitHubSignInConfig()).toEqual({ clientId: "id", clientSecret: "s" });
});

// --- the failure marker -------------------------------------------------------------

test("the return address names the provider and drops a previous failure", () => {
  expect(
    socialErrorReturnTo("https://x.test/login?returnTo=%2Fconnect&authError=google&error=x", "github"),
  ).toBe("/login?returnTo=%2Fconnect&authError=github");
});

test("a GitHub return without a verified primary address is told apart from a refusal", () => {
  expect(socialSignInFailure({ authError: "github", error: "email_not_found" })).toEqual({
    provider: "github",
    unverifiedEmail: true,
  });
  expect(socialSignInFailure({ authError: "github", error: "access_denied" })).toEqual({
    provider: "github",
    unverifiedEmail: false,
  });
  expect(socialSignInFailure({ authError: "google", error: "email_not_found" })).toEqual({
    provider: "google",
    unverifiedEmail: false,
  });
  expect(socialSignInFailure({ authError: "apple" })).toBeNull();
  expect(socialSignInFailure({})).toBeNull();
});

test("a provider the stack does not offer is never announced as having failed", () => {
  const both = { google: true, github: true, oauth: false };
  expect(offeredSignInFailure({ authError: "github" }, { google: true, github: false, oauth: false })).toBeNull();
  expect(offeredSignInFailure({ authError: "google" }, { google: false, github: true, oauth: false })).toBeNull();
  expect(offeredSignInFailure({ authError: "github" }, both)?.provider).toBe("github");
});

test("a chat's parked request is handed back without the failure markers", () => {
  expect(
    oauthResumeQuery({ client_id: "chat", state: "s", authError: "github", error: "email_not_found" }),
  ).toBe("client_id=chat&state=s");
});

// --- the badge ----------------------------------------------------------------------

test("the badge cookie names only a provider we know", () => {
  expect(lastSignInFromCookieValue("github")).toBe("github");
  expect(lastSignInFromCookieValue("google")).toBe("google");
  expect(lastSignInFromCookieValue("email_otp")).toBeNull();
  expect(lastSignInFromCookieValue(undefined)).toBeNull();
  expect(lastSignInFromCookies("a=1; birta_last_sign_in=github; b=2")).toBe("github");
  expect(lastSignInFromCookies("a=1")).toBeNull();
  expect(lastSignInFromCookies(null)).toBeNull();
});
