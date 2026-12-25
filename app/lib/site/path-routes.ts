// What the /s, /v and /t routes share: the move to a site's own host on an
// instance with a sites domain, the slash after a site's root, and the start document of
// a folder.

import { sitesDomain } from "./addresses";

/** A path segment that carries a viewer key; dropped on the way to a site's own host. */
const KEY_SEGMENT = /^~[^/]*$/;

/** One DNS label: anything else would let the redirect name another host. */
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Where an address of an instance of one address lives on an instance with a sites domain, or
 * null on an instance of one address: old links keep working once a domain is set.
 */
export function onOwnHost(req: Request, label: string): Response | null {
  const base = sitesDomain();
  if (base === null) return null;
  const host = `${label.toLowerCase()}.${base}`;
  if (!HOST_LABEL.test(label.toLowerCase())) return new Response(null, { status: 404 });
  const url = new URL(req.url);
  const parts = url.pathname.split("/").slice(3);
  if (parts[0] !== undefined && KEY_SEGMENT.test(parts[0])) parts.shift();
  const target = `https://${host}/${parts.join("/")}${url.search}`;
  return new Response(null, { status: 308, headers: { Location: target } });
}

/**
 * A site's root asked for without its slash goes to it with one, so the page's relative
 * links resolve inside the site rather than next to it.
 */
export function rootWithSlash(req: Request, spelledRoot: string): Response | null {
  const url = new URL(req.url);
  if (url.pathname !== spelledRoot) return null;
  return new Response(null, { status: 308, headers: { Location: `${spelledRoot}/${url.search}` } });
}

/** The stored file a path names: a folder opens its start document, as the edge does. */
export function filePath(req: Request, rest: string[]): string[] {
  const folder = rest.length === 0 || new URL(req.url).pathname.endsWith("/");
  return folder ? [...rest, "index.html"] : rest;
}
