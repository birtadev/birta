// A project's two identities and the address construction. The slug
// is the address — the left-most label of the served hostname — so it must be a
// valid DNS label; the name is the free-form label the owner reads, with no
// alphabet rules at all. The slug is derived from the name when the owner or the
// agent does not name one. Kept pure (no env, no I/O) so it is trivially
// testable and shareable with the client-side create form. The reason codes let
// each surface choose its own wording.

import { isVersionToken } from "./version-address";

// A DNS label: 1..63 chars, lowercase letters/digits/hyphens, no leading or
// trailing hyphen. Uppercase is rejected outright in an explicitly given slug
// (we do not silently lowercase — the address must match what the owner typed);
// a derived slug is lowercased during derivation instead.
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// The longest a slug may be — the DNS label limit, and the truncation target
// for a derived one.
export const MAX_SLUG_LENGTH = 63;

// Slugs that collide with platform hostnames. The admin panel is served on
// app.<base-domain> (see AUTH_TRUSTED_ORIGINS); www is reserved by convention.
const RESERVED = new Set(["app", "www"]);

// A version address is a project address with "-v<number>--<tail>" after it, so two
// hyphens in a row are what tells the two namespaces apart without asking the database. A
// project may not spell them, or it would shadow the version space of every other project.
// This also closes labels starting with "xn--", which used to pass.
const DOUBLE_HYPHEN = "--";

// Version addresses used to be <uuid>.<base-domain>, and the ban on
// uuid-shaped slugs outlived that form: lifting it would open addresses
// that some owners still hold as saved links to versions. The shape is the version
// token's own, read from where the tail is built rather than spelled again here.

// How long a project name may be. Generous enough for a real
// business name, short enough to stay one line in the list and the band.
export const MAX_NAME_LENGTH = 60;

export type SlugRejection = "invalid" | "reserved" | "double_hyphen";

export type SlugCheck = { ok: true } | { ok: false; reason: SlugRejection };

export type NameRejection = "name_invalid" | "name_link";

export type NameCheck = { ok: true } | { ok: false; reason: NameRejection };

/** Validate a project address for use as a subdomain label; reason code on failure. */
export function checkProjectSlug(slug: string): SlugCheck {
  if (!LABEL_RE.test(slug)) return { ok: false, reason: "invalid" };
  if (slug.includes(DOUBLE_HYPHEN)) return { ok: false, reason: "double_hyphen" };
  if (RESERVED.has(slug)) return { ok: false, reason: "reserved" };
  if (isVersionToken(slug)) return { ok: false, reason: "reserved" };
  return { ok: true };
}

// A name travels into invitation emails, and mail clients turn a link in it into a
// clickable one under our sender address. Only an unmistakable link is refused — a
// scheme or "www." — not a bare domain: real owners name projects after their sites
// ("Audit acme.ai", "Cabinet.FM"), and a bare domain is not what got abused.
const LINK_RE = /:\/\/|\bwww\./i;

// Line breaks and other control characters have no place in a one-line label, and in an
// email's subject they were tried as header injection.
const CONTROL_RE = /\p{Cc}/u;

/** Validate a project name: within the length cap, any alphabet, and not a link. */
export function checkProjectName(name: string): NameCheck {
  if (name.length === 0 || name.length > MAX_NAME_LENGTH || CONTROL_RE.test(name)) {
    return { ok: false, reason: "name_invalid" };
  }
  if (LINK_RE.test(name)) return { ok: false, reason: "name_link" };
  return { ok: true };
}

/**
 * A name an agent gave, cut to the cap at a word boundary. Agents write a whole sentence
 * as the name often enough that refusing each one costs a round trip; the answer says what
 * the name became.
 */
export function fitProjectName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length <= MAX_NAME_LENGTH) return trimmed;
  const head = trimmed.slice(0, MAX_NAME_LENGTH + 1);
  const cut = head.lastIndexOf(" ");
  // A single word longer than the cap has no boundary to cut at.
  return (cut > 0 ? head.slice(0, cut) : head.slice(0, MAX_NAME_LENGTH)).trim();
}

/** What an agent is told when its name was cut; empty when it fitted. */
export function nameCutNote(given: string, kept: string): string {
  if (given.trim() === kept) return "";
  return `\nThe name was longer than ${MAX_NAME_LENGTH} characters, so it was cut to "${kept}". Tell the owner; rename_project sets another.`;
}

// The icon shown before a project's name: exactly one emoji. A flag, a
// keycap, a skin-tone variant or a ZWJ sequence is one emoji and one grapheme.
export const DEFAULT_PROJECT_ICON = "🌐";

export type IconCheck = { ok: true } | { ok: false; reason: "icon_invalid" };

const EMOJI_RE = /^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic})/u;

/** Validate a project icon: a single grapheme that opens with an emoji. */
export function checkProjectIcon(icon: string): IconCheck {
  if (icon.length === 0 || icon.length > 32) return { ok: false, reason: "icon_invalid" };
  const graphemes = [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(icon)];
  if (graphemes.length !== 1 || !EMOJI_RE.test(icon)) return { ok: false, reason: "icon_invalid" };
  return { ok: true };
}

// Cyrillic → Latin, the transliteration behind "Кондитерская Мария" →
// "konditerskaya-mariya". Only lowercase keys: derivation lowercases
// first. Multi-letter outputs are the reason this is a table and not a range
// shift. The soft and hard signs map to nothing — they carry no sound. Ukrainian
// and Belarusian letters are included so those names derive as well as Russian
// ones; ъ/ь and the rest fall through to the separator rule.
const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
  щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
};

/**
 * Derive an address from a project name: transliterate, lowercase,
 * separators to hyphens, drop the rest. Returns an empty string when the name
 * yields no usable character (an emoji-only name) — the caller then asks for an
 * address instead of inventing one. The result still goes through
 * checkProjectSlug: a derived slug can land on a reserved word.
 */
export function deriveSlug(name: string): string {
  // Compose first, then transliterate BEFORE decomposing: ё and й are themselves
  // letter + mark, so stripping marks first would turn "Ёлка" into "elka" and
  // "Сергей" into "sergei". Pasted text can arrive already decomposed, which is
  // why the NFC pass is not optional.
  const composed = name.normalize("NFC").toLowerCase();
  const latin = [...composed].map((ch) => CYRILLIC[ch] ?? ch).join("");
  // Then decompose, so Latin diacritics become letter + combining mark, and drop
  // the marks: "Café Zoë" derives as "cafe-zoe" rather than losing both letters
  // to the separator rule below. Lowercased again afterwards: compatibility
  // decomposition introduces capitals of its own — № becomes "No", and without
  // this the N would be dropped, deriving "Пекарня №1" as "pekarnya-o1".
  const plain = latin.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
  const hyphenated = trimHyphens(plain.replace(/[^a-z0-9]+/g, "-"));
  // Trim again after the cut: truncating mid-word can leave a trailing hyphen,
  // which is not a valid label.
  return trimHyphens(hyphenated.slice(0, MAX_SLUG_LENGTH));
}

/** Collapse repeated hyphens and drop the leading and trailing ones. */
function trimHyphens(value: string): string {
  return value.replace(/-{2,}/g, "-").replace(/^-+/, "").replace(/-+$/, "");
}

/** Build the served site address from a project address label and the base domain. */
export function buildSiteAddress(slug: string, baseDomain: string): string {
  return `${slug}.${baseDomain}`;
}
