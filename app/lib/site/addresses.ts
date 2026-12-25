// Where a site and a version answer. One place decides it,
// because the instance decides it: with a sites domain each lives on its own host
// (`<label>.<domain>`), on an instance of one address under the panel's own host
// (`<panel>/s/<project>`, `/v/<version>`). Everything that shows,
// returns or compares an address goes through here.

import { getPublicBaseUrl, getPublicConfig } from "@/lib/config";
import { buildSiteAddress } from "@/lib/projects/name";
import { parseVersionAddress, versionAddressLabel } from "@/lib/projects/version-address";

export type SiteKind = "project" | "version";

/** The first path segment each kind of page lives under on an instance of one address. */
export const SITE_PATH_SEGMENT: Readonly<Record<SiteKind, string>> = { project: "s", version: "v" };

/** The sites domain, folded, or null on an instance of one address. */
export function sitesDomain(): string | null {
  return getPublicConfig().SITE_BASE_DOMAIN?.toLowerCase() ?? null;
}

/** True on an instance of one address: no sites domain is set. */
export function isOneAddressInstance(): boolean {
  return sitesDomain() === null;
}

/** The panel's origin, without a trailing slash. */
export function panelOrigin(): string {
  return new URL(getPublicBaseUrl()).origin;
}

/** Whether the panel is served over https; an instance of one address may run on plain http. */
export function panelIsHttps(): boolean {
  return new URL(getPublicBaseUrl()).protocol === "https:";
}

/** The panel's host, folded and without the port. */
export function panelHost(): string {
  return new URL(getPublicBaseUrl()).hostname.toLowerCase();
}

/** The panel's host as an address shows it: with its port, which a self-hosted instance often has. */
export function panelAddressHost(): string {
  return new URL(getPublicBaseUrl()).host.toLowerCase();
}

/**
 * The root a page of this kind is served under, without a trailing slash:
 * `https://<label>.<domain>` or `<panel>/<segment>/<label>`.
 */
export function siteRoot(kind: SiteKind, label: string): string {
  const base = sitesDomain();
  if (base !== null) return `https://${label}.${base}`;
  return `${panelOrigin()}/${SITE_PATH_SEGMENT[kind]}/${label}`;
}

/**
 * Where a site named by a bare label lives on an instance of one address: a version's
 * label is its token, anything else is a project's address.
 */
export function labelRoot(label: string): string {
  return siteRoot(parseVersionAddress(label) === null ? "project" : "version", label);
}

/** A project's own address as a URL root (no trailing slash). */
export function projectRoot(slug: string): string {
  return siteRoot("project", slug);
}

/** A version's own address as a URL root (no trailing slash). */
export function versionRoot(token: string): string {
  return siteRoot("version", versionAddressLabel(token));
}

/**
 * The project address as people read it: the bare host on an instance with a sites domain
 * (`cake-shop.pages.example.com`), the whole link on an instance of one address — there is no
 * host of its own to name.
 */
export function projectAddress(slug: string): string {
  const base = sitesDomain();
  return base === null ? `${projectRoot(slug)}/` : buildSiteAddress(slug, base);
}

/** An address as shown made openable: a bare host gets https, a link stays as it is. */
export function addressHref(address: string): string {
  return /^https?:\/\//i.test(address) ? address : `https://${address}`;
}
