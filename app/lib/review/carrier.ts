// The signing every carrier on a site host shares: a JSON payload
// packed as `<payload>.<signature>`, signed under a key of its own per carrier, and
// the cookie plumbing around it.
//
// Apart from lib/review/access.ts because the carriers outgrew one file: the grant,
// the sitting, the guest and the handoff live there, the project password's cookie in
// lib/visibility/password.ts. All of them sign the same way, and this is that way.

import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

import { getAppSecret } from "@/lib/config";
import { isOneAddressInstance, panelIsHttps } from "@/lib/site/addresses";

// Without separation the only thing telling a grant from a cookie is which optional
// field it carries — so each carrier signs under a key of its own.
// "key": the viewer key in a page address on an instance of one address.
export type Carrier = "grant" | "session" | "guest" | "handoff" | "live" | "password" | "key";

/** Purposes of a reversible store (lib/sealed.ts), each under a key of its own. */
export type Cipher = "password-cipher" | "webhook-cipher" | "account-webhook-cipher";

// Salt for the derivation. Fixed and public, as HKDF intends: what it buys is that
// these keys are unrelated to any other key derived from the same secret.
const KEY_SALT = "birta.review";

// Derived keys, held by (secret, carrier). A page load signs or verifies dozens of
// times — once per asset — and an HKDF per signature is pure waste when the inputs
// cannot change between them. Keyed by the secret rather than by the carrier alone so
// a process whose secret is replaced (only the tests do this) derives afresh.
const keyCache = new Map<string, Buffer>();

/**
 * A key per purpose, derived from the app secret rather than being it.
 *
 * The secret is also Better Auth's own signing key; two unrelated protocols keyed by
 * the same bytes is coupling that only gets worse as either grows. Derivation makes
 * every carrier key, the password cipher key and whatever Better Auth does with the
 * secret separate keys that happen to share one origin.
 */
export function keyFor(kind: Carrier | Cipher | "webhook-fingerprint"): Buffer {
  const secret = getAppSecret();
  const cacheKey = `${kind}\u0000${secret}`;
  const held = keyCache.get(cacheKey);
  if (held) return held;
  const derived = Buffer.from(hkdfSync("sha256", secret, KEY_SALT, kind, 32));
  keyCache.set(cacheKey, derived);
  return derived;
}

/** Detached signature over the encoded payload, under this carrier's own key. */
function sign(kind: Carrier, encoded: string): string {
  return createHmac("sha256", keyFor(kind)).update(encoded).digest("base64url");
}

/** Pack a payload as `<payload>.<signature>` — base64url, safe in a URL and a cookie. */
export function pack(kind: Carrier, payload: Record<string, string | number>): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(kind, encoded)}`;
}

/**
 * Unpack and verify a packed value, or null. The signature comparison is constant
 * time: these values travel in URLs and cookies, so a length-dependent compare
 * would leak the signature a byte at a time.
 */
export function unpack(kind: Carrier, value: string): unknown {
  const dot = value.indexOf(".");
  if (dot <= 0 || dot === value.length - 1) return null;
  const encoded = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1), "base64url");
  const expected = Buffer.from(sign(kind, encoded), "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch (_error: unknown) {
    return null;
  }
}

/** A string field of an unpacked payload, or null when it is absent or not a string. */
export function field(value: unknown, key: string): string | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const got: unknown = Reflect.get(value, key);
  return typeof got === "string" ? got : null;
}

/** The expiry of an unpacked payload, or null when it is missing or already past. */
export function liveUntil(value: unknown, now: number): number | null {
  if (typeof value !== "object" || value === null || !("e" in value)) return null;
  const got: unknown = Reflect.get(value, "e");
  return typeof got === "number" && got > now ? got : null;
}

/** Read one cookie out of a request's Cookie header. */
export function cookieValue(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * A carrier's cookie name for one scope. On a site's own host the name alone: the host
 * is the scope. On an instance of one address every site shares the panel's host, so the
 * scope goes into the name, and the `__Host-` prefix, which needs https, is dropped
 * where the instance has none.
 */
export function siteCookieName(name: string, scope: string): string {
  if (!isOneAddressInstance()) return name;
  const scoped = `${name}_${scope.replace(":", "_")}`;
  return panelIsHttps() ? scoped : scoped.replace(/^__Host-/, "");
}

/** One carrier's cookie for this scope out of a request. */
export function scopedCookieValue(req: Request, name: string, scope: string): string | null {
  return cookieValue(req, siteCookieName(name, scope));
}

/**
 * A host-scoped cookie as a Set-Cookie value. The __Host- prefix forbids a Domain
 * attribute, so a sibling subdomain cannot write it for another site (cookie tossing);
 * sites are always served over https, which is what makes the prefix usable. Lax, not
 * None: nothing embeds a site address in a frame, and Lax is what stops a cross-site
 * form post from arriving with the reader's cookie.
 */
export function hostCookie(name: string, scope: string, value: string, maxAgeSeconds: number): string {
  // Secure wherever the address is https: every site host, and an instance of one address
  // served over it.
  const secure = isOneAddressInstance() && !panelIsHttps() ? "" : "; Secure";
  return `${siteCookieName(name, scope)}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly${secure}; SameSite=Lax`;
}
