// Which route a request on a site's own host goes to, so an instance with a
// sites domain needs nothing in front of the app but TLS. Pure:
// the middleware hands it the host, the path and the instance's two addresses.

import { siteHosts } from "@/extensions/site-hosts";

export type HostRoute =
  // Not a site's request: the panel, a machine name, or one already on a site route.
  | { kind: "pass" }
  // The sites domain itself and its www: the panel's front page.
  | { kind: "redirect"; location: string }
  // A site's request, as the route that serves it.
  | { kind: "rewrite"; pathname: string };

// The routes a site's request lands on; one already there is left to the route's own host check.
const SITE_ROUTES = /^\/api\/(?:site|preview|custom)\//;
// A version's own uuid, or an older address shape the app refuses.
const VERSION_LABEL = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9][a-z0-9-]*--[0-9a-hjkmnp-tv-z]{26})$/;
// Hosts that name a machine rather than a site: an address, a single-label name (a
// container, localhost) or a private network's name (Fly's .internal and .flycast) —
// a TLS ask, health checks and calls from inside reach the app on these.
const MACHINE_HOST = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:.]+\]|[^.]+|.+\.(?:internal|flycast|local|localhost))$/;

/** The host without its port; an IPv6 address keeps its brackets. */
function hostName(rawHost: string): string {
  const host = rawHost.trim().toLowerCase();
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0] ?? "";
}

/** A folder's start document is asked for by its folder, as the edge does. */
function withIndex(pathname: string): string {
  return pathname.endsWith("/") ? `${pathname}index.html` : pathname;
}

/** Where a request goes, given the instance's sites domain and the panel's host (both folded). */
export function siteHostRoute(
  rawHost: string,
  pathname: string,
  search: string,
  sitesDomain: string,
  panelHost: string,
  panelOrigin: string,
): HostRoute {
  const host = hostName(rawHost);
  // The sites domain wins over the machine-name rule: an instance may well sit under
  // demo.localhost or an .orb.local name.
  const underSites = host === sitesDomain || host.endsWith(`.${sitesDomain}`);
  if (host === "" || host === panelHost || (!underSites && MACHINE_HOST.test(host))) return { kind: "pass" };
  if (SITE_ROUTES.test(pathname) || siteHosts.owns(pathname)) return { kind: "pass" };
  if (host === sitesDomain || host === `www.${sitesDomain}`) {
    return { kind: "redirect", location: `${panelOrigin}${pathname}${search}` };
  }
  if (!host.endsWith(`.${sitesDomain}`)) {
    return { kind: "rewrite", pathname: `/api/custom${withIndex(pathname)}` };
  }
  const label = host.slice(0, -(sitesDomain.length + 1)).split(".")[0] ?? "";
  const added = siteHosts.route(label);
  if (added !== null) return { kind: "rewrite", pathname: `${added}${withIndex(pathname)}` };
  if (VERSION_LABEL.test(label)) return { kind: "rewrite", pathname: `/api/preview/${label}${withIndex(pathname)}` };
  return { kind: "rewrite", pathname: `/api/site/${label}${withIndex(pathname)}` };
}
