import { type NextRequest, NextResponse } from "next/server";

import { routePage } from "@/extensions/routes";
import { getPublicBaseUrl, getPublicConfig, instanceHostsStamp } from "@/lib/config";
import { MARKED_LOCALES } from "@/lib/locale/path";
import { siteHostRoute } from "@/lib/site/host-route";
import { KEYED_HEADER } from "@/lib/site/keyed";

// The paths sites live under on an instance of one address: projects and versions.
const SITE_PATH = /^\/[sv](?:\/|$)/;

/**
 * Decides what a request is before anything renders: a site's own host, a machine's
 * address, or a page — whose address the version routes (extensions/routes).
 */
export function middleware(req: NextRequest): NextResponse {
  // The viewer-key mark is set in-process only; a client that sends one is refused so
  // the review surface never trusts a forged copy.
  if (req.headers.has(KEYED_HEADER)) return new NextResponse(null, { status: 400 });
  // A site's own host on an instance with a sites domain: routed here, so the
  // server in front of the app only terminates TLS.
  const site = siteRequest(req);
  if (site !== null) return site;
  if (isForeignWrite(req.method, req.nextUrl.pathname, req.headers.get("origin"), req.headers.get("host"))) {
    return NextResponse.json({ code: "forbidden" }, { status: 403 });
  }
  // Only the panel's pages carry a language; everything a machine reads keeps its own
  // address (see PANEL_PAGES).
  if (!PANEL_PAGES.test(req.nextUrl.pathname)) return NextResponse.next();
  // Pages of an instance of one address are the sites' own files: no language,
  // no text version, served exactly as asked.
  if (SITE_PATH.test(req.nextUrl.pathname)) return NextResponse.next();
  const page = routePage(req);
  // The panel is never shown inside another site's frame, and its files are what their
  // type says. Sites keep their own headers: their pages are the owners' to frame.
  page.headers.set("Content-Security-Policy", "frame-ancestors 'self'");
  page.headers.set("X-Content-Type-Options", "nosniff");
  return page;
}

// The API the panel's own pages call on the session cookie. The agent connection, the
// sign-in routes, uploads by token and the sites' own routes check their callers themselves.
const COOKIE_API = /^\/api\/(?:access|account|admin|projects)(?:\/|$)/;
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * A write to the panel's API sent by a page of another origin. The cookie is
 * SameSite=Lax, which already stops another site; this also stops a sibling host — a
 * published site under the same registrable domain, whose requests carry the cookie.
 * A caller that is not a browser sends no Origin and is judged by its credentials alone.
 */
export function isForeignWrite(
  method: string,
  pathname: string,
  origin: string | null,
  host: string | null,
): boolean {
  if (READS.has(method) || !COOKIE_API.test(pathname) || origin === null) return false;
  try {
    return new URL(origin).host !== (host ?? "");
  } catch (_error: unknown) {
    return true;
  }
}

/**
 * The panel's pages. Everything a machine reads keeps its own address and its own
 * language rules, and must never be rewritten:
 *  - `api` carries the owners' own sites (the host routing sends them to /api/site
 *    and /api/custom), the lead intake and the review widget's writes;
 *  - `mcp` and `.well-known` are the agent connection and its OAuth metadata;
 *  - `aux` is the analytics path rewritten in next.config.ts;
 *  - `og` renders the social images crawlers fetch, always in English.
 *
 * Two exclusions. First: the mark is part of the exclusion, not something checked
 * after it. Without the optional mark every machine surface would gain a second
 * address under the mark ("/de/api/site/<project>/index.html" serving an owner's HTML,
 * "/de/mcp", an OTP sign-in driven through a path the auth hooks no longer
 * recognise). Excluded means the router sees "/de/api/…", finds no such route and
 * answers 404 — which is the correct answer for an address that should not exist.
 *
 * Second: the files under public/ (images, documents) and the crawler files are served as they are, never rendered as a page,
 * so nothing here has a language to resolve. Listed by extension rather than by
 * "anything with a dot", so the payload addresses a soft navigation prefetches
 * (".rsc", ".json", ".segments/…") still get their rewrite.
 *
 * Checked in code rather than in the matcher: on an instance with a sites
 * domain every request of a site's host — its images included — has to reach the
 * middleware to be routed.
 */
const MARK = MARKED_LOCALES.map((locale) => `${locale}/`).join("|");
export const PANEL_PAGES_PATTERN =
  `/((?!(?:${MARK})?(?:api|mcp|aux|_next|\\.well-known|og)(?:/|$))(?!.*\\.(?:png|jpe?g|svg|gif|webp|avif|ico|txt|xml|webmanifest|docx|pptx|xlsx)$).*)`;
const PANEL_PAGES = new RegExp(`^${PANEL_PAGES_PATTERN}$`);

type InstanceHosts = { sites: string; panelHost: string; panelOrigin: string } | null;
let instanceHosts: { key: string; value: InstanceHosts } | null = null;

// Every request passes here, static files included: the config is parsed once per
// distinct value of the two settings, not on each request.
function readInstanceHosts(): InstanceHosts {
  const key = instanceHostsStamp();
  if (instanceHosts?.key === key) return instanceHosts.value;
  const { SITE_BASE_DOMAIN } = getPublicConfig();
  let value: InstanceHosts = null;
  if (SITE_BASE_DOMAIN !== undefined) {
    const panel = new URL(getPublicBaseUrl());
    value = {
      sites: SITE_BASE_DOMAIN.toLowerCase(),
      panelHost: panel.hostname.toLowerCase(),
      panelOrigin: panel.origin,
    };
  }
  instanceHosts = { key, value };
  return value;
}

/** A request on a site's own host, routed to the route that serves it; null for the panel's. */
function siteRequest(req: NextRequest): NextResponse | null {
  const hosts = readInstanceHosts();
  if (hosts === null) return null;
  const route = siteHostRoute(
    req.headers.get("host") ?? "",
    req.nextUrl.pathname,
    req.nextUrl.search,
    hosts.sites,
    hosts.panelHost,
    hosts.panelOrigin,
  );
  if (route.kind === "pass") return null;
  if (route.kind === "redirect") return NextResponse.redirect(route.location, 308);
  const target = req.nextUrl.clone();
  target.pathname = route.pathname;
  return NextResponse.rewrite(target);
}

export const config = {
  // Every request: which ones are the panel's pages is decided in code (PANEL_PAGES).
  // Next reads this value by parsing the file — only literals, no imports and no calls.
  matcher: ["/(.*)"],
};
