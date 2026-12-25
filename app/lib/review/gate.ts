// The route between the panel and a site host: the path the panel
// gate answers on, what may be handed to /login as a return target, and the single
// "nothing here" answer both surfaces give.


import { isOneAddressInstance, labelRoot } from "@/lib/site/addresses";

import { REVIEW_PREFIX } from "./access";

// The panel-side gate. Named a path rather than a page because nothing is rendered
// here — every branch ends in a redirect, a screen of the panel or the not-found answer.
export const SITE_ACCESS_PREFIX = "/api/site-access/";

// A hostname as the gate takes it: what a project address, a version address or a
// custom domain can be, folded to lower case. Anything else names no site.
const HOST_RE = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// On an instance of one address a site is named by its label alone: every site
// lives under the panel's host, so the label is the whole of what tells them apart.
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The host folded for comparison, or null when it cannot be a site's host. On an instance
 * of one address, the site's label instead.
 */
export function siteHostOf(value: string): string | null {
  const host = value.toLowerCase();
  return (isOneAddressInstance() ? LABEL_RE : HOST_RE).test(host) ? host : null;
}

/** The root of the site a gate reference names, as an absolute URL without a trailing slash. */
function siteRootUrl(host: string): string {
  return isOneAddressInstance() ? labelRoot(host) : `https://${host}`;
}

// Mirrors the edge's friendly not-found page: the project is gone, or the address
// never named anything — an address of the old version shape included.
const NOT_FOUND_HTML =
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<title>Nothing here</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;` +
  `padding:0 1rem;text-align:center;color:#1a1a1a">` +
  `<h1 style="font-size:1.5rem">Nothing here</h1>` +
  `<p style="color:#666">There is no site at this address.</p></body></html>`;

// Version and draft pages stay out of search indexes always, a project's address
// unless it is open by link without a password and the owner allowed indexing.
export const ROBOTS_HEADER = "noindex, nofollow";

/**
 * What every answer on an address with access behind it carries: never stored, and never keyed on
 * the URL alone, because who is asking decides what comes back. One object so the
 * pair cannot drift between the handlers that share the address.
 */
export const PER_VIEWER_HEADERS = { "Cache-Control": "private, no-store", Vary: "Cookie" };

/**
 * The one answer for "there is nothing at this address".
 *
 * Not cacheable, and keyed on the cookie: whether this is the answer now depends on
 * who is asking, so an intermediary holding it by URL alone would serve one owner's
 * refusal to the owner who may actually open the version.
 */
export function nothingHere(): Response {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": ROBOTS_HEADER,
      ...PER_VIEWER_HEADERS,
    },
  });
}

// Said to a browser that keeps completing the handshake and arriving without the
// cookie it was given. It is signed in and it does reach the site — telling it
// otherwise would send them looking for the wrong problem.
const COOKIE_REFUSED_HTML =
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<title>This browser is not keeping the sign-in</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;` +
  `padding:0 1rem;text-align:center;color:#1a1a1a">` +
  `<h1 style="font-size:1.5rem">This browser is not keeping the sign-in</h1>` +
  `<p style="color:#666">The site could not be opened because this browser is not ` +
  `storing the cookie it was given. Allow cookies for this address, or open it ` +
  `in another browser.</p></body></html>`;

/** The answer when the handshake keeps completing and the cookie never arrives. */
export function cookieRefused(): Response {
  return new Response(COOKIE_REFUSED_HTML, {
    status: 409,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": ROBOTS_HEADER,
      ...PER_VIEWER_HEADERS,
    },
  });
}

/**
 * A page inside the version, as it may be carried through the sign-in round trip:
 * a local path only, never an absolute URL and never a protocol-relative one.
 *
 * The trailing index.html is dropped because the edge adds it: a request for "/"
 * reaches us as "/index.html", and sending the browser back to that would change
 * the address bar — and, worse, split a page's remarks across two paths, since the
 * widget stores the path the browser shows.
 */
export function safeVersionPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/")) return "/";
  try {
    const url = new URL(value, "https://version.internal");
    const pathname = url.pathname.replace(/(^|\/)index\.html$/, "$1");
    const path = `${pathname === "" ? "/" : pathname}${url.search}`;
    // Checked on the RESULT, not on the input: resolving dot segments can put the
    // second slash back ("/..//evil.example" normalizes to "//evil.example"), and a
    // protocol-relative path in a Location header is an open redirect off this host.
    return path.startsWith("//") ? "/" : path;
  } catch (_error: unknown) {
    return "/";
  }
}

/**
 * Where a browser without a cookie is sent to be identified. `signin` skips the guest
 * handoff of a project open by link: a member asked to sign in from the password
 * screen.
 */
export function siteAccessPath(host: string, next: string | null | undefined, signin = false): string {
  const params = new URLSearchParams({ next: safeVersionPath(next) });
  if (signin) params.set("signin", "1");
  return `${SITE_ACCESS_PREFIX}${encodeURIComponent(host)}?${params.toString()}`;
}

/** Where the panel sends the browser back to, carrying the grant it just minted. */
export function siteGrantUrl(host: string, grant: string, next: string | null | undefined): string {
  const params = new URLSearchParams({ g: grant, next: safeVersionPath(next) });
  return `${siteRootUrl(host)}/${REVIEW_PREFIX}/grant?${params.toString()}`;
}

// Where the panel's handoff rides on the address it sends a reader back to.
//
// It is what stops the round trip repeating. The site host bounces a page it has no
// identity for; if the guest's cookie does not stick, that page would bounce again,
// and again. Seeing a live handoff, the host serves the page instead — with a
// throwaway identity if it has to — so a browser that keeps nothing still reads the
// site rather than looping between two hosts.
//
// The value is signed, short-lived and single-use (lib/review/access.ts), which is
// what keeps it from being a durable "treat me as a guest" flag that anybody could
// paste on — a member included. The widget also takes it out of the address bar on
// load, so nobody ends up copying a link with it (lib/review/boot.js).
export const GUEST_HANDOFF_PARAM = "_bh";

/**
 * Where the panel sends a reader who has no account, for a project open by link: the
 * page they asked for, carrying the handoff it just minted.
 */
export function siteGuestUrl(host: string, handoff: string, next: string | null | undefined): string {
  const root = siteRootUrl(host);
  // Parsed against the site's own root, then put back under it: on an instance of one
  // address the root carries a path, which a plain base URL would drop.
  const page = new URL(safeVersionPath(next), "https://site.invalid");
  page.searchParams.set(GUEST_HANDOFF_PARAM, handoff);
  return `${root}${page.pathname}${page.search}`;
}

/**
 * The only return target /login accepts for this feature: the gate itself, for a
 * well-formed host. A plain sign-in never adopts arbitrary returnTo input, so this is
 * validated narrowly.
 */
export function siteReturnTo(value: string | string[] | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith(SITE_ACCESS_PREFIX)) return null;
  try {
    const url = new URL(value, "https://return.internal");
    const host = siteHostOf(decodeURIComponent(url.pathname.slice(SITE_ACCESS_PREFIX.length)));
    if (host === null) return null;
    return siteAccessPath(host, url.searchParams.get("next"));
  } catch (_error: unknown) {
    return null;
  }
}
