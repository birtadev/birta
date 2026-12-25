// Which stored file a site address opens, where markdown documents are concerned. The edge
// turns a folder address into ".../index.html" before the app sees it; a folder that holds
// no index.html but an index.md opens the document — by the same row of the start-page set
// that makes it a version's start page.

import { ENTRY_POINT_NAMES, isMarkdownPath } from "@/lib/validation";

import { isSuspiciousSegment } from "@/lib/s3";

const [HTML_ENTRY = "index.html", MARKDOWN_ENTRY = "index.md"] = ENTRY_POINT_NAMES;

/**
 * The document to open instead of a missing ".../index.html", or null when the path
 * is not a folder's start page. Asked only after the HTML one turned out to be absent,
 * so a folder holding both opens its index.html.
 */
export function markdownEntryFor(rel: string): string | null {
  const slash = rel.lastIndexOf("/");
  const name = rel.slice(slash + 1);
  if (name !== HTML_ENTRY) return null;
  return `${rel.slice(0, slash + 1)}${MARKDOWN_ENTRY}`;
}

/**
 * A redirect from a folder address typed without its trailing slash to the folder, or
 * null when the path is not a folder holding a start page. The edge only turns "x/"
 * into "x/index.html", so "x" misses storage; redirecting (rather than serving the page
 * at "x") keeps the page's relative links resolving against the folder, as nginx and
 * static hosts do. Asked only after the path itself turned out to be absent.
 */
export async function folderRedirect(
  req: Request,
  path: string[],
  exists: (rel: string) => Promise<boolean>,
): Promise<Response | null> {
  const name = path.at(-1);
  if (name === undefined || name === "") return null;
  const folder = `${path.join("/")}/`;
  const hasEntry =
    (await exists(`${folder}${HTML_ENTRY}`)) || (await exists(`${folder}${MARKDOWN_ENTRY}`));
  if (!hasEntry) return null;
  // Relative to the address the browser asked for, so it holds behind the edge's rewrite.
  const { search } = new URL(req.url);
  return new Response(null, {
    status: 301,
    headers: { Location: `${encodeURIComponent(name)}/${search}` },
  });
}

/**
 * The page address a folder's index.md is known by, when it is that folder's start
 * page: the folder itself, as the browser shows it. Reached at ".../index.md" or at the
 * folder, it is one page, and its remarks have to be filed under one key — the way a
 * folder's index.html and the folder are. Null when it is not a folder's index.md, or
 * when the folder has an index.html, which is then the folder's page.
 */
export async function entryDocumentPage(
  served: string,
  htmlEntryExists: (rel: string) => Promise<boolean>,
): Promise<string | null> {
  const slash = served.lastIndexOf("/");
  if (served.slice(slash + 1) !== MARKDOWN_ENTRY) return null;
  const folder = served.slice(0, slash + 1);
  if (await htmlEntryExists(`${folder}${HTML_ENTRY}`)) return null;
  return encodeURI(`/${folder}`);
}

/**
 * The stored path a page address shows, when that page is a markdown document; null
 * for any other page. `page` is what the review widget keys a thread by — pathname
 * plus search, as the browser saw it.
 */
export async function documentPathForPage(
  page: string,
  exists: (rel: string) => Promise<boolean>,
): Promise<string | null> {
  const pathname = page.split(/[?#]/, 1)[0] ?? "";
  let segments: string[];
  try {
    segments = pathname.split("/").map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
  // The address is the reviewer's: a segment that could climb out of the version's
  // files (or hide a slash) names no document, as the serving routes refuse it too.
  const named = segments.slice(1, -1).concat(segments.at(-1) === "" ? [] : segments.slice(-1));
  if (named.some(isSuspiciousSegment)) return null;
  let rel = segments.join("/").replace(/^\/+/, "");
  if (rel === "" || rel.endsWith("/")) rel = `${rel}${HTML_ENTRY}`;
  if (isMarkdownPath(rel)) return (await exists(rel)) ? rel : null;
  const entry = markdownEntryFor(rel);
  if (entry === null || (await exists(rel))) return null;
  return (await exists(entry)) ? entry : null;
}
