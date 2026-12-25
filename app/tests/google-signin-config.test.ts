// Whether Google is a way into an account is a property of the stack: a
// deployment without its own OAuth client shows no button and no divider, and one that
// claims to have a client but has only half of it must not start at all.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { getGoogleSignInConfig } from "@/lib/config";

import { makeEnvHelpers } from "./helpers/env";

const ENV_KEYS = [
  "GOOGLE_SIGNIN_ENABLED",
  "GOOGLE_SIGNIN_CLIENT_ID",
  "GOOGLE_SIGNIN_CLIENT_SECRET",
] as const;
const { applyEnv, restoreEnv } = makeEnvHelpers(ENV_KEYS);

let savedEnv: Map<string, string | undefined>;
beforeEach(() => {
  savedEnv = applyEnv(Object.fromEntries(ENV_KEYS.map((key) => [key, undefined])));
});
afterEach(() => restoreEnv(savedEnv));

test("a stack that says nothing about Google has no Google sign-in", () => {
  expect(getGoogleSignInConfig()).toBeNull();
});

test("the switch off is the same as saying nothing, credentials or not", () => {
  applyEnv({
    GOOGLE_SIGNIN_ENABLED: "false",
    GITHUB_SIGNIN_ENABLED: "false",
    GOOGLE_SIGNIN_CLIENT_ID: "id.apps.googleusercontent.com",
    GOOGLE_SIGNIN_CLIENT_SECRET: "secret",
  });
  expect(getGoogleSignInConfig()).toBeNull();
});

test("the client vars passed down empty read as absent, not as an empty client", () => {
  // Compose spells an optional var `${VAR-}` so a stack that leaves Google alone really does hand the client over
  // as empty strings. The switch itself is not optional.
  applyEnv({
    GOOGLE_SIGNIN_ENABLED: "false",
    GOOGLE_SIGNIN_CLIENT_ID: "",
    GOOGLE_SIGNIN_CLIENT_SECRET: "",
  });
  expect(getGoogleSignInConfig()).toBeNull();
});

test("an empty switch is a missing one, and a mistyped one is refused", () => {
  applyEnv({ GOOGLE_SIGNIN_ENABLED: "   " });
  expect(getGoogleSignInConfig()).toBeNull();
  // "yes" must not read as "off": the button would simply never appear.
  applyEnv({ GOOGLE_SIGNIN_ENABLED: "yes" });
  expect(() => getGoogleSignInConfig()).toThrow(/GOOGLE_SIGNIN_ENABLED/);
});

test("half a client fails the stack instead of putting up a button that cannot work", () => {
  applyEnv({ GOOGLE_SIGNIN_ENABLED: "true", GOOGLE_SIGNIN_CLIENT_ID: "", GOOGLE_SIGNIN_CLIENT_SECRET: "" });
  expect(() => getGoogleSignInConfig()).toThrow();

  applyEnv({ GOOGLE_SIGNIN_CLIENT_ID: "id.apps.googleusercontent.com" });
  expect(() => getGoogleSignInConfig()).toThrow();

  applyEnv({ GOOGLE_SIGNIN_CLIENT_SECRET: "   " });
  expect(() => getGoogleSignInConfig()).toThrow();

  applyEnv({ GOOGLE_SIGNIN_CLIENT_SECRET: "secret" });
  expect(getGoogleSignInConfig()).toEqual({
    clientId: "id.apps.googleusercontent.com",
    clientSecret: "secret",
  });
});

test("a switch nobody can read is an error, not a quiet off", () => {
  applyEnv({
    GOOGLE_SIGNIN_ENABLED: "yes",
    GOOGLE_SIGNIN_CLIENT_ID: "id.apps.googleusercontent.com",
    GOOGLE_SIGNIN_CLIENT_SECRET: "secret",
  });
  expect(() => getGoogleSignInConfig()).toThrow();
});
