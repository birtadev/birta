// Where a chat may ask its authorization code to be sent. Registration is open, so a
// callback anywhere on the internet is normal: the consent page names its host and the
// owner decides. Our own hosts are the exception. A callback on the panel or on a site
// host lands the code on a page that anyone can publish there and that reads as ours,
// and the page walks away with the owner's token.

import { APIError } from "better-auth/api";

import { getAuthConfig, getPublicConfig } from "@/lib/config";

/** The plugin's registration and authorize endpoints, relative to the auth mount. */
export const MCP_REGISTER_ENDPOINT = "/oauth2/register";
export const MCP_AUTHORIZE_ENDPOINT = "/oauth2/authorize";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A host lower-cased and without the root dot: "example.com." resolves to example.com. */
function canonicalHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "");
}

/**
 * The host of a URL, canonical: "" when it has none (a native app's `com.app:/cb`),
 * null when it does not parse at all.
 */
function hostOfUrl(url: string): string | null {
  try {
    return canonicalHost(new URL(url.trim()).hostname);
  } catch (_error: unknown) {
    return null;
  }
}

/**
 * Every host whose pages we serve: the panel and the site base domain. Not the
 * trusted origins: those list the chats themselves (claude.ai, chatgpt.com).
 */
function ownHosts(): string[] {
  const panel = hostOfUrl(getAuthConfig().BETTER_AUTH_URL);
  const base = getPublicConfig().SITE_BASE_DOMAIN;
  // An instance of one address serves its pages under the panel's own host.
  const hosts = [panel, base === undefined ? null : canonicalHost(base)];
  return hosts.filter((host): host is string => host !== null && host !== "");
}

/**
 * Whether a callback points at one of our own hosts or anything under them. A
 * subdomain counts too: under the site base domain every label is a page someone
 * published, and under the panel host live the other instances with the same surfaces.
 */
export function isOwnHostRedirect(url: string): boolean {
  const host = hostOfUrl(url);
  // A callback our parser cannot read is refused rather than waved through: the plugin
  // and the browser may read it differently (an invalid punycode label under the site
  // base domain parses in Node but not in Bun).
  if (host === null) return true;
  // Loopback is the chat's own machine (Claude Code, Codex), even where a local instance's
  // panel also lives on localhost. No host at all is a native app's own scheme.
  if (host === "" || LOOPBACK_HOSTS.has(host)) return false;
  return ownHosts().some((own) => host === own || host.endsWith(`.${own}`));
}

/** The callbacks a registration body asks for; anything malformed is left to the plugin's schema. */
function registeredRedirects(body: unknown): string[] {
  if (typeof body !== "object" || body === null || !("redirect_uris" in body)) return [];
  const uris: unknown = body.redirect_uris;
  return Array.isArray(uris) ? uris.filter((uri): uri is string => typeof uri === "string") : [];
}

/** The callback an authorize request names in one of its parameter sets, if it names one. */
function authorizeRedirect(params: unknown): string[] {
  if (typeof params !== "object" || params === null || !("redirect_uri" in params)) return [];
  return typeof params.redirect_uri === "string" ? [params.redirect_uri] : [];
}

/**
 * Refuse a registration or an authorize request whose callback is on our own hosts.
 * Authorize is checked as well as registration: a client registered before this
 * guard existed would otherwise keep its callback.
 */
export function refuseOwnHostRedirect(path: string, body: unknown, query: unknown): void {
  const redirects =
    path === MCP_REGISTER_ENDPOINT ? registeredRedirects(body)
    // Authorize takes its parameters from the query on GET and from the body on POST.
    : path === MCP_AUTHORIZE_ENDPOINT ? [...authorizeRedirect(query), ...authorizeRedirect(body)]
    : [];
  if (!redirects.some(isOwnHostRedirect)) return;
  throw new APIError("BAD_REQUEST", {
    error: "invalid_redirect_uri",
    message: "redirect_uri cannot point at this service's own hosts",
    error_description: "redirect_uri cannot point at this service's own hosts",
  });
}
