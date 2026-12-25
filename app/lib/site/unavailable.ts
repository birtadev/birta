// What a visitor gets from a blocked project's addresses: its site, its
// own domain, its version addresses and its lead forms. Worded without the ban or the
// violation — the visitor is not the one it concerns — and in the browser's language,
// since a visitor has no account to take one from.

import { msg } from "@lingui/core/macro";
import { NextResponse } from "next/server";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { pickBrowserLocale } from "@/lib/locale/negotiate";

/** The visitor's language, from the browser's preference; English otherwise. */
function visitorI18n(req: Request): ReturnType<typeof getI18nInstance> {
  return getI18nInstance(pickBrowserLocale(req.headers.get("accept-language")));
}

/** Escape text for an HTML body; the sentences are ours, but a translation may hold "&". */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The "site unavailable" page; never cached, so lifting the block shows the site at once. */
export function siteUnavailable(req: Request): Response {
  const i18n = visitorI18n(req);
  const line = escapeHtml(i18n._(msg`This site is unavailable.`));
  const html =
    `<!doctype html><html lang="${i18n.locale}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${line}</title></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;` +
    `padding:0 1rem;text-align:center;color:#1a1a1a">` +
    `<h1 style="font-size:1.5rem">${line}</h1></body></html>`;
  return new Response(html, {
    status: 403,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/** The lead-form refusal: the form still shows, but takes nothing while the project is blocked. */
export function formUnavailable(req: Request): NextResponse {
  const i18n = visitorI18n(req);
  return NextResponse.json(
    { error: i18n._(msg`This form is unavailable.`), code: "form_unavailable" },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}
