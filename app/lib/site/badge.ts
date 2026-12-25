/**
 * The branding a live site carries. An owner may switch it
 * off per project; while it is on, it is meant to be seen: our mark and our name on a
 * filled brand pill, not a grey line hoping to pass unnoticed. A visitor's click on it
 * opens our own site.
 *
 * No script, no stylesheet of the site's, no font of ours, nothing fetched. A published
 * page must not be made slower or less private by our branding, and anything loaded
 * from elsewhere would be both. The page's own CSS cannot restyle it either: see
 * lib/site/isolate.ts.
 *
 * Not a hidden link: it says what it is and where it leads, and it is the visitor's
 * own click. `rel` keeps the page it links from out of the linked page's opener.
 */

import { links } from "@/extensions/links";
import { markSvgString } from "@/lib/brand/mark";
import { isolatedTag } from "@/lib/site/isolate";
import {
  getCompanyConfig,
  isProductionRuntime,
} from "@/lib/config";

// A number below the top of the 32-bit range, so a site's own overlay can still be
// put above the mark deliberately, and everything ordinary stays under it.
const LAYER = 2147480000;

// The brand teal and its foreground, as literals: a published page has none of our
// tokens, and the pill has to look the same on a white page and a black one.
const BRAND = "#1e7c71";

// Where the host sits; the rest of it is reset by isolatedTag.
const HOST_RULES = [
  "position:fixed",
  "bottom:16px",
  "right:16px",
  "left:auto",
  "top:auto",
  `z-index:${LAYER}`,
  "width:auto",
  "height:auto",
];

// The pill itself, inside the shadow root where only these rules apply.
const STYLE = [
  "display:inline-flex",
  "align-items:center",
  "gap:7px",
  "padding:9px 14px",
  "border-radius:9999px",
  `background:${BRAND}`,
  "color:#ffffff",
  "font:600 13px/1.2 system-ui,-apple-system,Segoe UI,Roboto,sans-serif",
  "letter-spacing:.01em",
  "text-decoration:none",
  "white-space:nowrap",
  "box-sizing:content-box",
  "box-shadow:0 1px 2px rgba(16,24,40,.16),0 10px 28px rgba(16,24,40,.22)",
].join(";");

/** Escape the few characters that could leave the attribute or the text node. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

let cached: string | undefined;

/**
 * The mark as it goes onto a page, always in English: the product name comes from
 * config, the wording is a literal, and neither the owner's language nor the
 * visitor's changes it.
 *
 * Built once per process on a built server: every input is deployment-wide, and this
 * runs on every page of every hosted site, where loading a message catalogue per view
 * is the expensive half of the work. Under `next dev` it is rebuilt each time, so an
 * edit to the wording or the config shows up without a restart.
 */
export function siteMarkTag(): string {
  if (!isProductionRuntime()) return build();
  cached ??= build();
  return cached;
}

/**
 * Assemble the tag from the product's config.
 *
 * English on every site, in every language, never translated: the badge
 * is the product's own name on someone else's page, and it reads the same wherever
 * that page is served. The visitor's language is not ours to guess here, and the
 * owner's is not what this page is written in.
 */
function build(): string {
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  const label = `Made with ${COMPANY_PRODUCT_NAME}`;
  const href = links.productSite();
  return (
    isolatedTag(
      "birta-mark",
      HOST_RULES,
      `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"` +
        ` style="${STYLE}">${markSvgString(16)}<span>${escapeHtml(label)}</span></a>`,
    )
  );
}
