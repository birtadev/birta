// The screens a site host shows in place of the site: the project
// password and the deleted version. Plain HTML of our own rather than panel pages: the
// password screen has to live on the site's own host, where the cookie it sets is
// read, and both are a single sentence and a form.
//
// They say only that there is a project here: no name, no
// content, nothing of the site.

import { msg } from "@lingui/core/macro";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { markSvgString } from "@/lib/brand/mark";
import { getCompanyConfig, getPublicBaseUrl } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";
import { PER_VIEWER_HEADERS, ROBOTS_HEADER, safeVersionPath, siteAccessPath } from "@/lib/review/gate";
import { REVIEW_PREFIX } from "@/lib/review/access";

/** Escape the few characters that could leave an attribute or a text node. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// The badge glyphs that say why the site is not shown (lucide key-round and trash-2).
const REASON_GLYPH = {
  password:
    '<path d="M2.6 17.4A2 2 0 0 0 2 18.8V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1' +
    'a1 1 0 0 1 1-1h.2a2 2 0 0 0 1.4-.6l.8-.8a6.5 6.5 0 1 0-4-4zM16.5 7.5h.01"/>',
  deleted: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/>',
} as const;

// The frame both screens share: Birta's own surface, light or dark as the reader's
// system is, with the brand's colours — a reader must see whose screen this is, not a
// stranger server's error page.
const FRAME_STYLE =
  ":root{color-scheme:light dark;--bg:#fafafa;--fg:#18181b;--mut:#52525b;--line:#e4e4e7;--surface:#fff;" +
  "--brand:#1c7066;--brand-fg:#fafafa;--lit:#83e7d1;--bad:#b42318}" +
  "@media (prefers-color-scheme:dark){:root{--bg:#0f1013;--fg:#e3e4e7;--mut:#8b8f97;--line:#2a2c31;" +
  "--surface:#16181d;--brand:#83e7d1;--brand-fg:#0f1013;--bad:#f47b74}}" +
  "*{box-sizing:border-box}" +
  "body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:40px 16px;background:var(--bg);color:var(--fg);" +
  "font:15px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased}" +
  "main{width:100%;max-width:320px;display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center}" +
  ".mark{position:relative;width:48px;height:48px;border-radius:13px;background:#18181b;color:var(--lit);display:grid;place-items:center}" +
  ".why{position:absolute;right:-7px;bottom:-7px;width:24px;height:24px;border-radius:999px;background:var(--surface);" +
  "border:1px solid var(--line);color:var(--fg);display:grid;place-items:center}" +
  ".why svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}" +
  "h1{margin:4px 0 0;font-size:20px;line-height:1.25;font-weight:600;letter-spacing:-.01em;text-wrap:balance}" +
  "form{width:100%;display:flex;flex-direction:column;gap:10px}" +
  "input{width:100%;font:inherit;font-size:14px;padding:9px 12px;border:1px solid var(--line);border-radius:9px;" +
  "background:var(--surface);color:var(--fg)}" +
  "input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px color-mix(in srgb,var(--brand) 25%,transparent)}" +
  "input[aria-invalid=true]{border-color:var(--bad)}" +
  ".go{display:inline-flex;justify-content:center;width:100%;font:inherit;font-size:14px;font-weight:600;padding:9px 14px;" +
  "border:0;border-radius:9px;background:var(--brand);color:var(--brand-fg);cursor:pointer;text-decoration:none}" +
  ".go:hover{filter:brightness(1.08)}.go:active{transform:scale(.98)}.go:disabled,input:disabled{opacity:.55;cursor:not-allowed}" +
  ".err{width:100%;margin:0;text-align:left;color:var(--bad);font-size:13px}" +
  ".aside{margin:4px 0 0;font-size:13px;color:var(--mut)}" +
  ".aside a{color:var(--fg);text-underline-offset:3px;text-decoration-color:var(--line)}";

/** One centred screen of ours: the mark with the reason on it, the title, the action. */
function page(locale: Locale, reason: keyof typeof REASON_GLYPH, title: string, body: string): string {
  return (
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${escapeHtml(title)}</title><style>${FRAME_STYLE}</style></head>` +
    `<body><main><span class="mark">${markSvgString(32)}` +
    `<span class="why"><svg viewBox="0 0 24 24" aria-hidden="true">${REASON_GLYPH[reason]}</svg></span></span>` +
    `<h1>${escapeHtml(title)}</h1>${body}</main></body></html>`
  );
}

/** Why the password screen is shown again: a wrong guess, or the pause after too many. */
export type PasswordProblem = { kind: "wrong" } | { kind: "paused"; minutes: number } | null;

/**
 * The password screen, with the reason it is back when it is. Posts to
 * the reserved path on the same host, carrying the page the reader asked for. The
 * sign-in link is for a member, who needs no password: it goes through the
 * panel gate asking for sign-in even though the project opens by link.
 */
export function passwordScreen(
  locale: Locale,
  place: { ref: string; root: string },
  next: string,
  problem: PasswordProblem,
  status: number,
): Response {
  const i18n = getI18nInstance(locale);
  const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
  const title = i18n._(msg`This project is password protected`);
  const said =
    problem === null
      ? ""
      : problem.kind === "wrong"
        ? i18n._(msg`Wrong password`)
        : i18n._(msg`Too many attempts. Try again in ${problem.minutes} min.`);
  const signin = new URL(siteAccessPath(place.ref, next, true), getPublicBaseUrl()).toString();
  const body =
    `<form method="post" action="${escapeHtml(place.root)}/${REVIEW_PREFIX}/password">` +
    `<input type="hidden" name="next" value="${escapeHtml(safeVersionPath(next))}">` +
    `<input type="password" name="password" autocomplete="current-password" required autofocus ` +
    `aria-label="${escapeHtml(i18n._(msg`Password`))}" placeholder="${escapeHtml(i18n._(msg`Password`))}" ` +
    `${said === "" ? "" : ' aria-invalid="true" aria-describedby="said"'}${problem?.kind === "paused" ? " disabled" : ""}>` +
    // The reason sits under the field it is about, not above the whole screen.
    (said === "" ? "" : `<p id="said" class="err" role="alert">${escapeHtml(said)}</p>`) +
    `<button type="submit" class="go"${problem?.kind === "paused" ? " disabled" : ""}>` +
    `${escapeHtml(i18n._(msg`Open`))}</button></form>` +
    `<p class="aside"><a href="${escapeHtml(signin)}">` +
    `${escapeHtml(i18n._(msg`Sign in to ${COMPANY_PRODUCT_NAME}`))}</a></p>`;
  return new Response(page(locale, "password", title, body), {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": ROBOTS_HEADER, ...PER_VIEWER_HEADERS },
  });
}

/**
 * The deleted version's screen, for someone with access to its live
 * project: what happened, and the way to the project's address.
 */
export function versionDeletedScreen(locale: Locale, projectUrl: string): Response {
  const i18n = getI18nInstance(locale);
  const title = i18n._(msg`This version was deleted`);
  const body =
    `<a class="go" href="${escapeHtml(projectUrl)}">${escapeHtml(i18n._(msg`Open the project`))}</a>`;
  return new Response(page(locale, "deleted", title, body), {
    status: 410,
    headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": ROBOTS_HEADER, ...PER_VIEWER_HEADERS },
  });
}
