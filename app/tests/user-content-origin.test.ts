// User content must run only on its own site host, and a chat's
// OAuth callback must never land on one of our own hosts (panel or site).

import { afterEach, beforeEach, expect, test } from "bun:test";

import { isOwnHostRedirect, refuseOwnHostRedirect } from "../lib/mcp/redirect-guard";
import { isOwnSiteHost } from "../lib/site/serve";

import { makeEnvHelpers } from "./helpers/env";

const ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-42",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  // The chats themselves are trusted origins; they must stay valid callbacks.
  AUTH_TRUSTED_ORIGINS: "https://claude.ai,https://chatgpt.com",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "5",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));
let saved: Map<string, string | undefined>;
beforeEach(() => {
  saved = applyEnv(ENV);
});
afterEach(() => restoreEnv(saved));

function on(host: string): Request {
  return new Request(`https://${host}/index.html`, { headers: { host } });
}

test("user content is served only on its own whole site host", () => {
  expect(isOwnSiteHost(on("cake-shop.pages.example"), "cake-shop")).toBe(true);
  expect(isOwnSiteHost(on("Cake-Shop.Pages.Example"), "cake-shop")).toBe(true);
  // A project slugged after the panel's label no longer passes on the panel host.
  expect(isOwnSiteHost(on("instance.example"), "instance")).toBe(false);
  expect(isOwnSiteHost(on("instance.example"), "p--5q2t3hg01v92hbyc4nqn2zekk0")).toBe(false);
  expect(isOwnSiteHost(on("cake-shop.evil.example"), "cake-shop")).toBe(false);
  expect(isOwnSiteHost(on("other.pages.example"), "cake-shop")).toBe(false);
});

test("callbacks on the panel, the site domain or anything under them are our own hosts", () => {
  expect(isOwnHostRedirect("https://instance.example/api/anon/p--5q2t3hg01v92hbyc4nqn2zekk0/index.html")).toBe(true);
  expect(isOwnHostRedirect("https://website-copy-review.pages.example/cb")).toBe(true);
  expect(isOwnHostRedirect("https://p--6k2sv4rqa5mampfn41xzypphkg.pages.example/")).toBe(true);
  expect(isOwnHostRedirect("https://pages.example/")).toBe(true);
  expect(isOwnHostRedirect("https://pr-158.test.instance.example/cb")).toBe(true);
  expect(isOwnHostRedirect("https://INSTANCE.EXAMPLE/x")).toBe(true);
  // The root dot names the same host to DNS.
  expect(isOwnHostRedirect("https://instance.example./x")).toBe(true);
  expect(isOwnHostRedirect("https://p--x.pages.example./x")).toBe(true);
});

test("the chats' own callbacks, loopback and look-alike hosts stay allowed", () => {
  expect(isOwnHostRedirect("https://claude.ai/api/mcp/auth_callback")).toBe(false);
  expect(isOwnHostRedirect("https://chatgpt.com/connector/oauth/abc")).toBe(false);
  expect(isOwnHostRedirect("http://localhost:33418/callback")).toBe(false);
  expect(isOwnHostRedirect("http://127.0.0.1:9999/callback")).toBe(false);
  expect(isOwnHostRedirect("http://[::1]:9999/callback")).toBe(false);
  expect(isOwnHostRedirect("https://instance.example.evil.example/cb")).toBe(false);
  expect(isOwnHostRedirect("https://notinstance.example/cb")).toBe(false);
  expect(isOwnHostRedirect("cursor://anysphere.cursor-mcp/oauth/callback")).toBe(false);
  expect(isOwnHostRedirect("com.example.app:/oauth/callback")).toBe(false);
});

// Spellings the live run tried against the guard; each must still resolve to our host
// after a runtime or URL-parser upgrade, or an authorization code lands on a published page.
test.each([
  "https://p--x.pages.example:443/cb",
  "https://P--X.PAGES.EXAMPLE/cb",
  "https://claude.ai@p--x.pages.example/cb",
  "https://p--x.pages\u3002example/cb",
  "https://p--x%2epages.example/cb",
  " https://p--x.pages.example/cb",
  "http://p--x.pages.example/cb",
  "https://p--x.pages.example\\@claude.ai/cb",
])("the bypass spelling %p is still our own host", (url) => {
  expect(isOwnHostRedirect(url)).toBe(true);
});

test("a callback the guard cannot parse is refused rather than waved through", () => {
  expect(isOwnHostRedirect("not a url")).toBe(true);
  // Invalid punycode under the site base domain: Bun's URL rejects it, the plugin did not.
  expect(isOwnHostRedirect("https://xn--p--x-.pages.example/cb")).toBe(true);
});

test("registration and authorize refuse an own-host callback, other endpoints pass", () => {
  const bad = "https://instance.example/api/anon/p--5q2t3hg01v92hbyc4nqn2zekk0/index.html";
  expect(() =>
    refuseOwnHostRedirect("/oauth2/register", { redirect_uris: ["https://claude.ai/api/mcp/auth_callback", bad] }, {}),
  ).toThrow("redirect_uri cannot point at this service's own hosts");
  expect(() => refuseOwnHostRedirect("/oauth2/authorize", undefined, { redirect_uri: bad })).toThrow();
  expect(() =>
    refuseOwnHostRedirect("/oauth2/register", { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }, {}),
  ).not.toThrow();
  expect(() => refuseOwnHostRedirect("/sign-in/email", { redirect_uris: [bad] }, { redirect_uri: bad })).not.toThrow();
  expect(() => refuseOwnHostRedirect("/oauth2/register", { redirect_uris: "oops" }, {})).not.toThrow();
});
