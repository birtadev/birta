// Which shape the dashboard lists the owner's sites in: rows in a table,
// or the grid of cards. The choice belongs to the owner's browser and nothing else —
// it is never stored against the account, so a second device opens on the default.
//
// A cookie rather than local storage, even though the server never keeps it: the HTML
// leaves before any script of ours runs, so without the hint arriving in the request
// the first paint is always the table, and an owner who picked cards would watch it
// flash on every load. The server only reads what the browser sends.
//
// Only the rules live here, so a server component can read the request's cookie
// without pulling in anything that touches `document`; the browser side is
// lib/site-view-browser.ts.

/** The two ways the dashboard can list sites. */
export type SiteView = "table" | "tiles";

/** What an owner who has never chosen sees, on every browser. */
export const DEFAULT_SITE_VIEW: SiteView = "table";

// `__Host-` like the review cookie. The panel and the published sites sit on
// different registrable domains on most instances, but the
// prefix is what keeps that from being load-bearing: were they ever to share a parent
// domain, a published site could set a `Domain=`-scoped cookie of this name that the
// panel would receive and that the panel — writing host-only cookies — could never
// clear. The prefix forbids Domain outright. It mandates Secure, which is why the write always sets it: every deployed
// panel and the local compose instance are https. A panel opened over plain http
// (`bun run dev` on localhost) is where the write can be refused, silently — which is
// why the writer checks that it landed.
export const SITE_VIEW_COOKIE = "__Host-birta_site_view";

// A display preference has no reason to expire while the owner keeps using the same
// browser; signing out is what clears it, not a lapse of time.
//
// A year is what we ask for, and what Chrome and Firefox keep. Safari does not: ITP
// caps a cookie written by a script at seven days, and this one is written by the
// panel rather than sent from the server. So on Safari the shape is remembered for a
// week from the last visit, and an owner who stays away longer opens on the table
// again. Accepted deliberately: lifting the cap means writing the cookie server-side,
// which is a round trip on every switch and the codebase's first server action, for a
// preference that costs one click to set again.
const MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Anything unexpected in the cookie means "no choice yet", not an error. */
export function asSiteView(value: string | undefined | null): SiteView {
  return value === "tiles" || value === "table" ? value : DEFAULT_SITE_VIEW;
}

/**
 * The `document.cookie` assignment that remembers a view, or forgets it when the
 * view is null. One builder for both: a set and a clear that drift apart on Path
 * would leave a cookie no clear can reach.
 */
export function siteViewCookie(view: SiteView | null): string {
  // SameSite=Lax: the panel is only ever reached top-level, and Lax is what keeps the
  // preference out of cross-site requests. Secure is required by the name's prefix.
  return (
    `${SITE_VIEW_COOKIE}=${view ?? ""}; Path=/; Max-Age=${view === null ? 0 : MAX_AGE_SECONDS}; ` +
    "SameSite=Lax; Secure"
  );
}

/**
 * Pick the remembered view out of a Cookie header's worth of pairs, or null when
 * this browser remembers nothing. Null rather than the default, even though almost
 * every caller wants the default: the writer checks its own write by reading the jar
 * back, and "no cookie at all" has to be distinguishable from "a cookie holding the
 * default" or a refused write would report success.
 */
export function siteViewFrom(cookies: string): SiteView | null {
  for (const part of cookies.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name !== SITE_VIEW_COOKIE) continue;
    const stored = value.join("=");
    // An owner-writable cookie can hold anything; anything else is no choice.
    return stored === "tiles" || stored === "table" ? stored : null;
  }
  return null;
}
