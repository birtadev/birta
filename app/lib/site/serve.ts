// Shared site-serving core: one file of a project's live site from
// current/ storage, with visit counting on page documents. Both surfaces use it
// so they never diverge — the default address route (/api/site, project from the
// subdomain) and the custom-domain route (/api/custom, project from the Host).
// Each caller resolves the project its own way; this owns everything after.

import { isMarkdownPath } from "@/lib/validation";

import { getAnalyticsConfig, getPublicConfig, getS3Config } from "@/lib/config";
import { recordVisit } from "@/lib/analytics/repo";
import { folderRedirect, markdownEntryFor } from "@/lib/documents/paths";
import { renderStoredDocument } from "@/lib/documents/render";
import { clientIp, dayKey, isLikelyBot, visitorHash } from "@/lib/analytics/visitor";
import { injectBeforeBody, MAX_INJECTED_BYTES } from "@/lib/html-inject";
import { logger } from "@/lib/logger";
import { injectReviewWidget } from "@/lib/review/asset";
import { PER_VIEWER_HEADERS, ROBOTS_HEADER } from "@/lib/review/gate";
import { siteMarkTag } from "@/lib/site/badge";
import { keepUnderRoot } from "@/lib/site/root-shim";
import {
  contentTypeFor,
  currentPrefix,
  etagMatches,
  getS3Client,
  isSuspiciousSegment,
  statOrNull,
} from "@/lib/s3";
import { platformIconFallback } from "@/lib/site/platform-icon";

// Mirrors the edge's friendly not-found page: an address with no live site
// (unknown, unpublished, or deleted project) is a normal visitor-facing state.
const NOT_FOUND_HTML =
  `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
  `<title>No site here yet</title></head>` +
  `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;` +
  `padding:0 1rem;text-align:center;color:#1a1a1a">` +
  `<h1 style="font-size:1.5rem">No site here yet</h1>` +
  `<p style="color:#666">If this is your address, publish your site through your agent ` +
  `and it will appear here.</p></body></html>`;

/** The host a request arrived on, without its port — neither address ever carries one. */
export function hostOf(req: Request): string {
  return (req.headers.get("host") ?? "").split(":")[0] ?? "";
}

/**
 * Whether the request arrived on this label's own site host (<label>.<base-domain>),
 * the only origin user content may run on. Compared whole, never by prefix: a prefix
 * check let a project slugged after the panel's own label ("panel" → panel.example.com) serve
 * its script same-origin with the panel.
 */
export function isOwnSiteHost(req: Request, label: string): boolean {
  const base = getPublicConfig().SITE_BASE_DOMAIN?.toLowerCase();
  // An instance of one address has no site hosts at all.
  if (base === undefined) return false;
  return hostOf(req).toLowerCase() === `${label.toLowerCase()}.${base}`;
}

/** The shared visitor-facing 404 page (same shape as the edge's). */
export function siteNotFound(): Response {
  return new Response(NOT_FOUND_HTML, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

// A page document (a "site open" to count) vs an asset: the edge
// appends index.html for directory requests, so an .html suffix identifies a
// page open; everything else streaming through here is an asset.
function isPageDocument(rel: string): boolean {
  return rel.endsWith(".html");
}

// current/ is rewritten in place on publish/rollback, so assets are cacheable
// but never immutable: a bounded max-age keeps repeat views off the app while
// capping how long a replaced site can look stale; ETag revalidation covers
// the rest.
const ASSET_MAX_AGE_SECONDS = 300;

/**
 * Count the page open without ever failing the response: a config or DB problem
 * costs a count, not a served page. Obvious bots are skipped, and the
 * caller only reaches this once the document exists — a 404 is not a visit. The
 * record is fire-and-forget so it never adds request latency.
 */
export function countVisit(req: Request, project: string, projectId: string): void {
  try {
    const userAgent = req.headers.get("user-agent") ?? "";
    if (isLikelyBot(userAgent)) return;
    const { ANALYTICS_SALT, ANALYTICS_TIMEZONE } = getAnalyticsConfig();
    const day = dayKey(new Date(), ANALYTICS_TIMEZONE);
    const hash = visitorHash(clientIp(req), userAgent, day, project, ANALYTICS_SALT);
    void recordVisit(projectId, day, hash).catch((e: unknown) => {
      logger.warn("analytics.record_failed", {
        project,
        error: e instanceof Error ? e.message : String(e),
      });
    });
  } catch (e: unknown) {
    logger.warn("analytics.count_failed", {
      project,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * The mark to splice into this page, or null when it must not — or cannot — be shown.
 * Never fails the page: a visitor's site must not go down because this edition's own name
 * is missing from its config, the same rule the visit count follows. The cost of failing
 * this way is our mark not appearing, which is ours to notice in the log.
 */
async function markFor(project: ServableProject): Promise<string | null> {
  try {
    // Any owner may hide the mark: the stored setting decides alone.
    if (project.hideBadge) return null;
    return siteMarkTag();
  } catch (e: unknown) {
    try {
      logger.warn("site.mark_failed", {
        project: project.slug,
        error: e instanceof Error ? e.message : String(e),
      });
    } catch (_logFailed: unknown) {
      // The logger reads config too, and a config that cannot be read is one of the
      // reasons we are here — a failing log must not become the failure a visitor's
      // page pays for.
    }
    return null;
  }
}

// The resolved project the caller wants served; only these fields are needed.
// The slug, not the owner-facing name: it keys the storage prefix and the
// per-day visitor hash, and it never changes.
export interface ServableProject {
  id: string;
  slug: string;
  activePublicationId: string | null;
  userId: string;
  // Whether the owner hid our mark on this site (any owner may).
  hideBadge: boolean;
}

/** How this reader is served, decided by the access check in front. */
export interface ServeOptions {
  // Put the Birta menu on pages.
  widget: boolean;
  // Anyone holding the address reads it: no sign-in, no password. Only then may an
  // asset sit in a shared cache, since nobody else's answer differs.
  open: boolean;
  // Search engines may index it.
  indexable: boolean;
  // A page asked for by a reader whose panel session was not yet confirmed — false
  // turns the page away.
  confirmPage: () => Promise<boolean>;
  // The path the site sits under, as the widget needs it; empty on the site's own host.
  root?: string;
}

/** The headers every page of a project's address carries, per its access. */
function pageHeaders(type: string, options: ServeOptions): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": type,
    // no-store so a returning visitor's page open always reaches this route to be
    // counted, not the browser cache; private once access depends on who asks.
    "Cache-Control": options.open ? "no-store" : PER_VIEWER_HEADERS["Cache-Control"],
    // The menu, the password and the sign-in all depend on the cookie.
    Vary: PER_VIEWER_HEADERS.Vary,
  };
  if (!options.indexable) headers["X-Robots-Tag"] = ROBOTS_HEADER;
  return headers;
}

/** The page with the mark and, for a reader who gets one, the menu. */
async function dressPage(
  project: ServableProject,
  page: Uint8Array<ArrayBuffer>,
  options: ServeOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  // The widget first, on the page as stored: the digest it carries is what live
  // update compares a fresh copy against.
  const withWidget = options.widget ? injectReviewWidget(page, options.root ?? "") : page;
  const mark = await markFor(project);
  const marked = mark === null ? withWidget : injectBeforeBody(withWidget, mark);
  return keepUnderRoot(marked, options.root ?? "");
}

/**
 * Serve one file of a live site from current/ storage and count page opens. The
 * caller has already resolved (and host-bound) the project; a project with no
 * active publication reads as "no site here", as does a missing file — except at
 * an icon address, where the platform's own mark stands in (platform-icon).
 */
export async function serveProjectFile(
  req: Request,
  project: ServableProject,
  path: string[],
  options: ServeOptions,
): Promise<Response> {
  if (path.some(isSuspiciousSegment)) return siteNotFound();
  const rel = path.join("/");
  // A live site is a project with an active publication; created-but-unpublished
  // and deleted projects have none and must read as "no site here" — a page of
  // ours, so it carries our icon too.
  if (project.activePublicationId === null) {
    return platformIconFallback(rel) ?? siteNotFound();
  }

  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  let served = rel;
  let file = sites.file(`${currentPrefix(project.slug)}${served}`);
  let stat = await statOrNull(file);
  // A folder with no index.html opens its index.md.
  const entry = stat === null ? markdownEntryFor(rel) : null;
  if (entry !== null) {
    served = entry;
    file = sites.file(`${currentPrefix(project.slug)}${served}`);
    stat = await statOrNull(file);
  }
  // A site that ships no icon of its own inherits the platform's, so a hosted
  // site never shows the browser's blank-document icon; a folder asked for
  // without its slash goes to the folder; anything else missing is a plain
  // not-found.
  if (stat === null) {
    const redirect = await folderRedirect(
      req,
      path,
      async (key) => (await statOrNull(sites.file(`${currentPrefix(project.slug)}${key}`))) !== null,
    );
    return redirect ?? platformIconFallback(rel) ?? siteNotFound();
  }

  const page = isMarkdownPath(served) || isPageDocument(rel);
  // A page is where the panel session is confirmed; an asset rides on the cookie alone.
  if (page && !(await options.confirmPage())) return siteNotFound();
  if (isMarkdownPath(served)) {
    return serveDocument(req, project, file, {
      identity: `${currentPrefix(project.slug)}${served}:${stat.etag}`,
      path: served,
    }, options);
  }

  if (page) {
    // Only a page document that exists is a page open — count after the 404 check.
    countVisit(req, project.slug, project.id);
    const headers = pageHeaders(contentTypeFor(rel), options);
    // The mark rides on the page, not in the stored files: whether it
    // shows follows the setting as it is NOW, without anything being republished.
    //
    // Next answers HEAD through this route and discards the body, so reading the page
    // whole for it would be work for a response that is only its headers. Past the
    // size cap the file is streamed as it is — a document that big is not a page
    // anybody reads, and holding it in memory per request is the expensive half.
    if (req.method === "HEAD" || stat.size > MAX_INJECTED_BYTES) {
      return new Response(file.stream(), { headers });
    }
    const stored = new Uint8Array(await file.arrayBuffer());
    return new Response(await dressPage(project, stored, options), { headers });
  }

  // Assets stream through the app on every address (the edge no longer reads
  // storage directly — the sites bucket stays private), so they carry the
  // caching identity storage already tracks: ETag + Last-Modified, a bounded
  // max-age, and a 304 for revalidations instead of a fresh storage read.
  const headers: Record<string, string> = {
    "Content-Type": contentTypeFor(rel),
    ETag: stat.etag,
    "Last-Modified": stat.lastModified.toUTCString(),
    // Shared caching only where nobody's answer differs; behind access the browser
    // keeps it but asks every time, so a closed project closes its files too.
    "Cache-Control": options.open ? `public, max-age=${ASSET_MAX_AGE_SECONDS}` : "private, no-cache",
  };
  if (!options.open) headers["Vary"] = PER_VIEWER_HEADERS.Vary;
  if (!options.indexable) headers["X-Robots-Tag"] = ROBOTS_HEADER;
  if (etagMatches(req.headers.get("if-none-match"), stat.etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(file.stream(), { headers });
}

/**
 * A markdown document of the live site, as the page the product draws for it: counted as a
 * page open and carrying the mark exactly like an HTML page, since a site of documents is
 * a site like any other. The stored source itself is never handed out on any address —
 * reading it is the agent's.
 */
async function serveDocument(
  req: Request,
  project: ServableProject,
  file: Bun.S3File,
  stored: { identity: string; path: string },
  options: ServeOptions,
): Promise<Response> {
  countVisit(req, project.slug, project.id);
  const headers = pageHeaders("text/html; charset=utf-8", options);
  if (req.method === "HEAD") return new Response(null, { headers });
  const page = new TextEncoder().encode(
    await renderStoredDocument({
      ...stored,
      read: async () => new Uint8Array(await file.arrayBuffer()),
    }),
  );
  return new Response(await dressPage(project, page, options), { headers });
}
