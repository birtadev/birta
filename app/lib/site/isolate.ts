/**
 * Our chrome on a page someone else wrote — the branding pill (lib/site/badge.ts),
 * for one — wrapped so the page's own CSS
 * cannot restyle it. A report's global `svg{width:100%}` once blew the pill up into a
 * disc; nothing a site writes may do that again.
 *
 * The markup goes into a closed declarative shadow root: the site's selectors cannot
 * reach inside, and it needs no script, which this chrome must never carry. The one
 * element left in the page's DOM, the host, has every property that places or shows
 * it forced inline with `!important` — a level no stylesheet rule can outrank — after
 * `all:initial`, which also stops the page's inherited properties at the door.
 *
 * What stays out of reach without a script: the top layer. A transform or filter on
 * the page's <body> still moves or tints the host along with the page.
 */

// Reset first, then the defaults every host shares; the caller's rules come after and
// win, since later declarations of the same property do.
const BASE = [
  "all:initial",
  "display:block",
  "margin:0",
  "padding:0",
  "border:0",
  "transform:none",
  "filter:none",
  "opacity:1",
  "visibility:visible",
  "pointer-events:auto",
];

/** A custom element hosting `inner` in a closed declarative shadow root. */
export function isolatedTag(name: string, hostRules: readonly string[], inner: string): string {
  const style = [...BASE, ...hostRules].map((rule) => `${rule}!important`).join(";");
  return `<${name} style="${style}"><template shadowrootmode="closed">${inner}</template></${name}>`;
}
