import { DEFAULT_LOCALE, isLocale, type Locale } from "./locales";

/**
 * Best supported language from an Accept-Language header.
 *
 * A pure function on the header string: the sign-in hooks read it off a request
 * object, the render reads it through next/headers, and both have to negotiate
 * identically — the language shown at sign-in is the one stored on the account.
 *
 * Quality values order the candidates; anything unparseable or unknown falls
 * through to English rather than failing whatever is being rendered or sent.
 */
export function pickBrowserLocale(header: string | null | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  const best = header
    .split(",")
    .map((part) => {
      const [tag = "", ...params] = part.trim().split(";");
      // A q parameter that is present but unreadable is not the same as absent: the
      // header is malformed, so the candidate sinks rather than claiming top weight.
      const quality = params.find((param) => /^\s*q=/i.test(param));
      const q = quality === undefined ? 1 : Number.parseFloat(quality.replace(/^\s*q=/i, ""));
      return {
        // "en-GB" and "en" are one language here; the region names no catalog.
        language: (tag.split("-")[0] ?? "").toLowerCase(),
        // A malformed q ("q=abc") sinks to the bottom instead of poisoning the sort.
        q: Number.isFinite(q) ? q : 0,
      };
    })
    .filter((candidate) => candidate.language !== "" && candidate.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((candidate) => candidate.language)
    // The guard is handed in whole so the found value arrives already typed as a
    // locale; testing membership a second time to satisfy the checker would leave
    // two places to keep in step.
    .find(isLocale);
  return best ?? DEFAULT_LOCALE;
}
