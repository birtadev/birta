// The shape every one of our emails has: a light card on a grey
// canvas, the product's name above the heading, inline styles only.
//
// One module because mail clients strip <style> and external CSS, so every rule is
// written on the element that needs it — and a second copy of that markup is how two
// emails from the same product end up looking like two products.
//
// It is also the only place that escapes. Our mail carries text people
// wrote — a visitor's answer, a remark, a project's name — and an unescaped `<` there
// would be markup in someone's inbox rather than the character they typed.

/** Text as HTML: the five characters that would otherwise be markup. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * A URL safe to put in an href. Only the two schemes an email link ever needs are
 * allowed through; anything else — `javascript:` above all — becomes a dead anchor
 * rather than a link that runs. Our own links are built from configuration, so this
 * is a floor under the file, not a doubt about a particular caller.
 */
export function safeHref(url: string): string {
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) ? escapeHtml(trimmed) : "#";
}

// The type stack every part of the card shares: what mail clients actually have.
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Text colours, named once so the parts below cannot drift apart. */
export const INK = "#18181b";
const MUTED = "#71717a";
const SOFT = "#52525b";
export const CANVAS = "#f4f4f5";

interface ShellInput {
  // The language attribute of the document, so a screen reader pronounces it right.
  locale: string;
  // The edition's brand (COMPANY_PRODUCT_NAME), above the heading.
  productName: string;
  heading: string;
  // Already-built HTML for the body of the card. Callers build it with the helpers
  // below, which escape; a caller passing raw text here would be escaping nothing.
  bodyHtml: string;
}

/** The card, with the caller's body inside it. */
export function emailShell({ locale, productName, heading, bodyHtml }: ShellInput): string {
  return `<!doctype html>
<html lang="${escapeHtml(locale)}">
  <body style="margin:0;padding:0;background-color:${CANVAS};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:${CANVAS};padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="440" cellpadding="0" cellspacing="0" style="max-width:440px;width:100%;background-color:#ffffff;border-radius:12px;padding:40px 32px;font-family:${FONT};color:${INK};">
            <tr>
              <td style="font-size:14px;color:${MUTED};padding-bottom:8px;">${escapeHtml(productName)}</td>
            </tr>
            <tr>
              <td style="font-size:20px;font-weight:600;padding-bottom:24px;">${escapeHtml(heading)}</td>
            </tr>
            <tr>
              <td>${bodyHtml}</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** A line of ordinary prose. */
export function paragraph(text: string, tone: "ink" | "soft" | "muted" = "soft"): string {
  const color = tone === "ink" ? INK : tone === "soft" ? SOFT : MUTED;
  return `<p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:${color};">${escapeHtml(text)}</p>`;
}

/** Text the person wrote, kept as they wrote it — line breaks and all. */
export function quoted(text: string): string {
  return `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:${INK};white-space:pre-wrap;">${escapeHtml(text)}</p>`;
}

/** A small caption above or beside something — a form's name, a time, a signature. */
export function caption(text: string): string {
  return `<p style="margin:0 0 8px;font-size:12px;color:${MUTED};">${escapeHtml(text)}</p>`;
}

/** One "label — value" line, as a lead's fields read. */
export function fieldLine(label: string, value: string): string {
  return `<p style="margin:0 0 6px;font-size:14px;line-height:1.5;color:${INK};"><span style="color:${MUTED};">${escapeHtml(label)}</span><br />${escapeHtml(value).replaceAll("\n", "<br />")}</p>`;
}

/** The way into the panel: a plain link rather than a button, one per block. */
export function actionLink(url: string, text: string): string {
  return `<p style="margin:0 0 8px;font-size:14px;"><a href="${safeHref(url)}" style="color:#2563eb;text-decoration:underline;">${escapeHtml(text)}</a></p>`;
}

/** A card inside the card: one lead, or one version's remarks. */
export function block(innerHtml: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;"><tr><td style="border-top:1px solid #e4e4e7;padding-top:16px;">${innerHtml}</td></tr></table>`;
}

/**
 * A short string set apart to be read at a glance and selected in one tap — the
 * sign-in code, and nothing else so far. Here rather than in the template that uses
 * it, so it is built from the same palette as the card around it.
 */
export function slab(text: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:36px;font-weight:700;letter-spacing:10px;font-family:'SF Mono',SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace;background-color:${CANVAS};border-radius:8px;padding:20px 0;text-align:center;color:${INK};">${escapeHtml(text)}</td></tr></table>`;
}

/** The closing note under every message, in smaller, quieter type. */
export function footnote(text: string): string {
  return `<p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:${MUTED};">${escapeHtml(text)}</p>`;
}

/**
 * The plain-text half of a message: one array entry per block, joined by newlines.
 *
 * Runs of BLANK ENTRIES collapse to one, so the separators a renderer emits between
 * blocks never stack into a column of gaps. What it deliberately does not do is touch
 * the inside of an entry: a visitor's answer or a remark carries the blank lines its
 * writer typed, and the HTML half keeps them — the two halves of one message must not
 * say it differently.
 */
export function plainText(blocks: (string | null)[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    if (block === null) continue;
    const blank = block.trim() === "";
    if (blank && (lines.length === 0 || lines.at(-1) === "")) continue;
    lines.push(blank ? "" : block);
  }
  while (lines.at(-1) === "") lines.pop();
  return lines.join("\n");
}
