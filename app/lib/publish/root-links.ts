// Links from the address root in a published version. On an instance of one
// address a site sits under a path, so `/style.css` names the panel's root, not the
// site's: the version is still published, and the agent is told which links will not
// open, so it can make them relative.

import { load } from "cheerio";

import { LEAD_SUBMIT_PREFIX } from "@/lib/publish";

export interface RootLink {
  file: string;
  link: string;
}

// The attributes a page names another file or page in.
const LINK_ATTRIBUTES = ["src", "href", "action", "poster", "data"] as const;
// `url(/…)` in a stylesheet, quoted or not.
const CSS_URL = /url\(\s*(['"]?)(\/[^'")\s]*)\1\s*\)/g;
// How many links the answer names; past it, a count stands for the rest.
export const MAX_ROOT_LINKS = 20;

/** Whether a link is from the address root: one slash, not two (a host), and not ours. */
function fromRoot(link: string): boolean {
  const trimmed = link.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return false;
  // Form posts are put under the site's root as the page runs (lib/site/root-shim.ts).
  return !trimmed.startsWith(`/${LEAD_SUBMIT_PREFIX}/`);
}

/** The root links of one stylesheet's text. */
function cssLinks(css: string): string[] {
  return [...css.matchAll(CSS_URL)].map((m) => m[2] ?? "").filter(fromRoot);
}

/** The root links of one page: its attributes, its srcset lists and its inline styles. */
function htmlLinks(html: string): string[] {
  const $ = load(html);
  const found: string[] = [];
  for (const name of LINK_ATTRIBUTES) {
    $(`[${name}]`).each((_i, el) => {
      const value = $(el).attr(name);
      if (value !== undefined && fromRoot(value)) found.push(value.trim());
    });
  }
  $("[srcset]").each((_i, el) => {
    for (const candidate of ($(el).attr("srcset") ?? "").split(",")) {
      const url = candidate.trim().split(/\s+/)[0] ?? "";
      if (fromRoot(url)) found.push(url);
    }
  });
  $("style").each((_i, el) => {
    found.push(...cssLinks($(el).text()));
  });
  $("[style]").each((_i, el) => {
    found.push(...cssLinks($(el).attr("style") ?? ""));
  });
  return found;
}

/** Every link from the address root in a version's files, once per file and link. */
export function findRootLinks(entries: Record<string, Uint8Array>): RootLink[] {
  const decoder = new TextDecoder();
  const out: RootLink[] = [];
  for (const [file, bytes] of Object.entries(entries).sort(([a], [b]) => a.localeCompare(b))) {
    const lower = file.toLowerCase();
    const links = lower.endsWith(".html") || lower.endsWith(".htm")
      ? htmlLinks(decoder.decode(bytes))
      : lower.endsWith(".css")
        ? cssLinks(decoder.decode(bytes))
        : [];
    for (const link of new Set(links)) out.push({ file, link });
  }
  return out;
}

/** The lines the agent's answer gets about them; none when there are none. */
export function rootLinksNote(links: RootLink[]): string[] {
  if (links.length === 0) return [];
  const lines = [
    "Links from the address root — this server opens every site under its own path, so " +
      "they will not open there. Make them relative (style.css, not /style.css):",
  ];
  for (const { file, link } of links.slice(0, MAX_ROOT_LINKS)) lines.push(`- ${file}: ${link}`);
  if (links.length > MAX_ROOT_LINKS) lines.push(`- and ${links.length - MAX_ROOT_LINKS} more`);
  return lines;
}
