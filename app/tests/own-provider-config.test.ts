// Whether the stack's own provider is a way in is a property of the stack, like Google and
// GitHub — except that the stack also says where the provider lives, so there is more
// of it to leave half-filled.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { ownProviderEntry, ownProviderOffered, ownProviderUser } from "@/lib/auth-own-provider";
import { getOwnProviderConfig } from "@/lib/config";

import { makeEnvHelpers } from "./helpers/env";

const FULL: Record<string, string> = {
  OAUTH_SIGNIN_ENABLED: "true",
  OAUTH_SIGNIN_NAME: "Example ID",
  OAUTH_SIGNIN_CLIENT_ID: "client",
  OAUTH_SIGNIN_CLIENT_SECRET: "secret",
  OAUTH_SIGNIN_AUTHORIZATION_URL: "https://id.example.test/authorize",
  OAUTH_SIGNIN_TOKEN_URL: "https://id.example.test/token",
  OAUTH_SIGNIN_USERINFO_URL: "https://id.example.test/userinfo",
  OAUTH_SIGNIN_SCOPE: "openid  email",
  OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL: "true",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(FULL));

let savedEnv: Map<string, string | undefined>;
beforeEach(() => {
  savedEnv = applyEnv(Object.fromEntries(Object.keys(FULL).map((key) => [key, undefined])));
});
afterEach(() => restoreEnv(savedEnv));

test("a stack that says nothing about the provider has none, and a mistyped switch is refused", () => {
  expect(getOwnProviderConfig()).toBeNull();
  applyEnv({ OAUTH_SIGNIN_ENABLED: "yes" });
  expect(() => getOwnProviderConfig()).toThrow(/OAUTH_SIGNIN_ENABLED/);
});

test("the switch off needs nothing else, and empty values read as absent", () => {
  applyEnv({ OAUTH_SIGNIN_ENABLED: "false", OAUTH_SIGNIN_CLIENT_ID: "" });
  expect(getOwnProviderConfig()).toBeNull();
});

test("a full description is the provider, its scopes split on whitespace", () => {
  applyEnv(FULL);
  expect(getOwnProviderConfig()).toEqual({
    name: "Example ID",
    clientId: "client",
    clientSecret: "secret",
    authorizationUrl: "https://id.example.test/authorize",
    tokenUrl: "https://id.example.test/token",
    userInfoUrl: "https://id.example.test/userinfo",
    scopes: ["openid", "email"],
    requireVerifiedEmail: true,
  });
});

test("any one value missing fails the stack instead of putting up a button that cannot work", () => {
  for (const key of Object.keys(FULL).filter((name) => name !== "OAUTH_SIGNIN_ENABLED")) {
    applyEnv({ ...FULL, [key]: "" });
    expect(() => getOwnProviderConfig()).toThrow(new RegExp(key));
  }
});

test("an endpoint that is not an https address is refused: the token travels there", () => {
  applyEnv({ ...FULL, OAUTH_SIGNIN_TOKEN_URL: "http://id.example.test/token" });
  expect(() => getOwnProviderConfig()).toThrow(/OAUTH_SIGNIN_TOKEN_URL/);
  applyEnv({ ...FULL, OAUTH_SIGNIN_USERINFO_URL: "not a url" });
  expect(() => getOwnProviderConfig()).toThrow(/OAUTH_SIGNIN_USERINFO_URL/);
});

test("the screen offers a configured provider", () => {
  applyEnv(FULL);
  expect(ownProviderOffered(getOwnProviderConfig(), "en")).toBeTrue();
  expect(ownProviderOffered(null, "en")).toBeFalse();
});

test("whether a verified address is required is said in one of two words", () => {
  applyEnv({ ...FULL, OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL: "no" });
  expect(() => getOwnProviderConfig()).toThrow(/OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL/);
  applyEnv({ OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL: "false" });
  expect(getOwnProviderConfig()?.requireVerifiedEmail).toBeFalse();
});

test("the setting decides only what the provider's silence means", () => {
  for (const required of [true, false]) {
    for (const no of [false, "false", 0, "no"]) {
      expect(ownProviderUser({ email_verified: no }, required).emailVerified).toBeFalse();
    }
    for (const yes of [true, "true", "True"]) {
      expect(ownProviderUser({ email_verified: yes }, required).emailVerified).toBeTrue();
    }
    expect(ownProviderUser({}, required).emailVerified).toBe(!required);
  }
});

test("the sign-in itself follows the setting", async () => {
  // The type asks for emailVerified; the provider's own answer, email_verified, is absent.
  const silent = { emailVerified: false };
  for (const required of ["true", "false"]) {
    applyEnv({ ...FULL, OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL: required });
    const entry = ownProviderEntry(getOwnProviderConfig()!, "https://birta.example.test");
    expect(await entry.mapProfileToUser?.(silent)).toMatchObject({ emailVerified: required === "false" });
  }
});
