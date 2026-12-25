// Pages on an instance of one address: every site lives under the panel's own
// host, at /s/<project>, /v/<version> and /t/<page>, and runs in the browser's sandbox
// so its script never acts with the panel's session.
//
// A sandboxed page is an origin of its own that the browser invents, so its own
// requests — files, the Birta menu, forms, live update — carry no cookies of the host.
// The access decision is made once, on the page navigation, with the cookies the
// browser holds; the panel then answers with its own page at the clean address, and
// the site opens in a frame on an address carrying a viewer key: the same carriers,
// signed into the address. Everything the frame asks for under that address is let in
// on the key alone. A key address opened as a tab is sent to the clean address to be
// decided afresh.

import { createHmac, timingSafeEqual } from "node:crypto";

import { getReviewConfig } from "@/lib/config";
import { scopedCookieValue, liveUntil, field, keyFor, pack, siteCookieName, unpack } from "@/lib/review/carrier";
import { REVIEW_COOKIE, REVIEW_GUEST_COOKIE, REVIEW_PREFIX, type AccessScope } from "@/lib/review/access";
import { safeVersionPath } from "@/lib/review/gate";
import { reviewRefusal } from "@/lib/review/refusals";
import { isNavigation, type SiteTarget } from "@/lib/visibility/admit";
import { gateSiteRequest, withCookie, type SitePlace } from "@/lib/visibility/host";
import { PASSWORD_COOKIE } from "@/lib/visibility/password";

import { FRAME_SANDBOX_TOKENS, framePage, reframePage } from "./frame-page";
import { KEYED_HEADER } from "./keyed";

// The segment that carries the key, in front of the site's own path.
const KEY_MARK = "~";

// The header the widget proves with that it runs in the page the key was minted for.
const PROOF_HEADER = "x-birta-proof";

// What a page of a site may do in the sandbox: run its scripts, send its forms, open
// windows that leave the sandbox (the Birta mark), show dialogs, save files and take
// the whole tab on a link the reader follows. Not the host's cookies and storage,
// which is the point.
const SANDBOX = `sandbox ${FRAME_SANDBOX_TOKENS}`;

// The carriers a key holds, by their field in the key.
const CARRIED = { r: REVIEW_COOKIE, g: REVIEW_GUEST_COOKIE, w: PASSWORD_COOKIE } as const;

/** The key segment and the site's own path after it. */
export function splitKey(path: string[]): { key: string | null; rest: string[] } {
  const first = path[0];
  if (first === undefined || !first.startsWith(KEY_MARK)) return { key: null, rest: path };
  return { key: first.slice(KEY_MARK.length), rest: path.slice(1) };
}

/** The cookies a browser holds for this scope once this response is in: carried, then set. */
function heldCarriers(req: Request, scope: AccessScope, setCookie: string | null): Record<string, string> {
  const held: Record<string, string> = {};
  for (const [slot, name] of Object.entries(CARRIED)) {
    const value = scopedCookieValue(req, name, scope);
    if (value !== null) held[slot] = value;
  }
  if (setCookie !== null) {
    const eq = setCookie.indexOf("=");
    const name = setCookie.slice(0, eq);
    const value = setCookie.slice(eq + 1).split(";")[0] ?? "";
    for (const [slot, base] of Object.entries(CARRIED)) {
      if (siteCookieName(base, scope) === name) held[slot] = value;
    }
  }
  return held;
}

/** A viewer key for what this browser holds here, or null when it holds nothing. */
export function mintKey(req: Request, scope: AccessScope, setCookie: string | null): string | null {
  const held = heldCarriers(req, scope, setCookie);
  if (Object.keys(held).length === 0) return null;
  const { REVIEW_SESSION_TTL_SECONDS } = getReviewConfig();
  return pack("key", { t: scope, e: Date.now() + REVIEW_SESSION_TTL_SECONDS * 1000, ...held });
}

/**
 * The request as the key makes it: its cookies replaced by the carriers the key holds,
 * and marked as let in on a key. Null for a key that is forged, expired or another
 * site's.
 */
export function keyedRequest(req: Request, key: string, scope: AccessScope): Request | null {
  const carried = unpack("key", key);
  if (liveUntil(carried, Date.now()) === null || field(carried, "t") !== scope) return null;
  const cookies: string[] = [];
  for (const [slot, name] of Object.entries(CARRIED)) {
    const value = field(carried, slot);
    if (value !== null) cookies.push(`${siteCookieName(name, scope)}=${value}`);
  }
  const headers = new Headers(req.headers);
  headers.set("cookie", cookies.join("; "));
  headers.set(KEYED_HEADER, "1");
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : req.body;
  // `duplex` is what a streamed body needs; the DOM types do not know it yet.
  const init: RequestInit & { duplex: "half" } = { method: req.method, headers, body, duplex: "half" };
  return new Request(req.url, init);
}

/**
 * Whether a navigation is the tab itself rather than a frame: only the panel's page
 * opens a key address, in its frame. A convenience, not a guard — the key alone opens
 * files, never the menu; a browser that does not say (plain http off localhost) is
 * moved to the clean address by the page's own script (root-shim.ts).
 */
function opensAsTab(req: Request): boolean {
  return req.headers.get("sec-fetch-dest") === "document";
}

/**
 * Whether the site, asked on the key, answers that it wants the reader elsewhere — a
 * sign-in, a request for access, its password: in a frame that cannot be done, so the
 * panel's page decides again.
 */
function leavesKey(res: Response, keyRoot: string): boolean {
  if (res.status === 401 || res.status === 403) return true;
  if (res.status < 300 || res.status >= 400) return false;
  const location = res.headers.get("location") ?? "";
  if (location.startsWith(`${keyRoot}/`)) return false;
  // A relative Location stays where the page is, under the key.
  const relative = !location.startsWith("/") && !/^[a-z][a-z0-9+.-]*:/i.test(location);
  return !relative;
}

/** The headers every answer under a site's path carries: the sandbox, and no referrer. */
function sandboxed(res: Response, readable: boolean): Response {
  const headers = new Headers(res.headers);
  if (!headers.has("Content-Security-Policy")) headers.set("Content-Security-Policy", SANDBOX);
  // The key is in the address: it never leaves with a link the page follows.
  headers.set("Referrer-Policy", "no-referrer");
  if (readable) {
    // The sandboxed page is another origin to its own host. "*" is never honoured for
    // a request that carries cookies, so it opens only what was let in on the key or
    // what anyone without credentials would get anyway.
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Access-Control-Expose-Headers", "ETag, Content-Length");
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/**
 * The key's second half, never in the address and never in the site's page: held only
 * by the panel's page that the deciding browser got, which hands it to its own frame,
 * and asked of every call to the Birta menu. A key address alone opens the page's
 * files and nothing more.
 */
export function proofFor(key: string): string {
  return createHmac("sha256", keyFor("key")).update(`proof:${key}`).digest("base64url");
}

/** Whether a call under a key carries the proof minted for that key. */
function proven(req: Request, key: string): boolean {
  const sent = Buffer.from(req.headers.get(PROOF_HEADER) ?? "");
  const expected = Buffer.from(proofFor(key));
  return sent.length === expected.length && timingSafeEqual(sent, expected);
}

/** A call to the Birta menu rather than a file; the widget's own script is a file. */
function isMenuCall(rest: string[]): boolean {
  return rest[0] === REVIEW_PREFIX && !(rest.length === 2 && rest[1] === "widget.js");
}

/** The answer to a sandboxed page's preflight: what its own calls may send. */
export function preflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PATCH, DELETE",
      "Access-Control-Allow-Headers": `Content-Type, ${PROOF_HEADER}`,
      "Access-Control-Max-Age": "600",
    },
  });
}

/** The page the request is for, inside the site: from the request line, still encoded. */
function pageAfter(req: Request, prefix: string): string {
  const url = new URL(req.url);
  const inside = url.pathname.toLowerCase().startsWith(prefix.toLowerCase())
    ? url.pathname.slice(prefix.length)
    : "/";
  return safeVersionPath(`${inside === "" ? "/" : inside}${url.search}`);
}

/** A redirect that keeps nothing in caches and leaks no key onward. */
function seeOther(location: string, setCookie: string | null = null): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  if (setCookie !== null) headers.append("Set-Cookie", setCookie);
  return new Response(null, { status: 303, headers });
}

export interface PathSite {
  scope: AccessScope;
  // The site's label and clean root (`/s/<project>`).
  place: SitePlace;
  // The root as the request line spells it, for slicing the page out of it.
  spelled: string;
  key: string | null;
  // The site's own path after the key, as the route took it.
  rest: string[];
  // What access is decided on, or null when the site answers on its own (it is gone,
  // or blocked): then nothing is asked first.
  target: SiteTarget | null;
  // Serve the request as the site's own host would, under the root the widget calls.
  serve: (req: Request, routePrefix: string, root: string) => Promise<Response>;
}

/**
 * One request under a site's path. A page navigation is decided with the browser's own
 * cookies and, once let in, answered with the panel's page that frames the address with
 * a viewer key; everything under a key address is served on the key.
 */
export async function servePathSite(req: Request, site: PathSite): Promise<Response> {
  if (req.method === "OPTIONS") return preflight();
  const { scope, place, spelled, key } = site;
  const keyRoot = key === null ? null : `${place.root}/${KEY_MARK}${key}`;
  const keyed = key === null ? null : keyedRequest(req, key, scope);
  const navigation = isNavigation(req);

  if (key !== null && keyRoot !== null) {
    const keyedSpelled = `${spelled}/${KEY_MARK}${key}`;
    const clean = `${place.root}${pageAfter(req, keyedSpelled)}`;
    // A key address opened as a tab — copied, bookmarked, followed out of the frame:
    // the clean address decides afresh, in whichever browser it is.
    if (navigation && opensAsTab(req)) return seeOther(clean);
    // The frame's key ran out: the panel's page around it decides again.
    if (navigation && keyed === null) return sandboxed(reframePage(clean), true);
    // An expired key, or a menu call without the page's proof (a copied key address):
    // the widget asks for a fresh decision.
    if (keyed === null || (!navigation && isMenuCall(site.rest) && !proven(req, key))) {
      return sandboxed(reviewRefusal("access_lost"), true);
    }
    const served = await site.serve(keyed, keyedSpelled, keyRoot);
    if (navigation && leavesKey(served, keyRoot)) return sandboxed(reframePage(clean), true);
    return sandboxed(served, true);
  }

  if (navigation && site.target !== null) {
    const gate = await gateSiteRequest(req, site.target, site.rest, spelled, place);
    if (gate.kind === "answer") return gate.response;
    const minted = gate.viewer === null ? null : mintKey(req, scope, gate.setCookie);
    if (minted !== null) {
      const keyed = `${place.root}/${KEY_MARK}${minted}`;
      const framed = framePage(place.ref, place.root, keyed, pageAfter(req, spelled), proofFor(minted));
      return withCookie(framed, gate.setCookie);
    }
    // A reader with nothing to carry — a crawler on an open project — reads in place.
    return withCookie(sandboxed(await site.serve(req, spelled, place.root), false), gate.setCookie);
  }
  return sandboxed(await site.serve(req, spelled, place.root), !navigation);
}
