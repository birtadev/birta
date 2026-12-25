// Project tags: the one rule set every surface applies — the panel's
// editor, its HTTP routes and the online MCP. A tag is a
// short text on a project, shared by everyone who reaches it; the text alone decides
// what tag it is, so two surfaces that normalised differently would split one tag in two.
// Pure and dependency-free, so the panel's browser code imports it as is.

/** How many tags one project may carry. */
export const TAGS_MAX = 5;
/** How long one tag may be after normalisation, in characters as a person sees them. */
export const TAG_LENGTH_MAX = 20;

/** Why a tag or a set of tags was refused; the HTTP body carries it as `code`. */
export type TagRefusalCode = "tag_empty" | "tag_too_long" | "too_many_tags";

export const TAG_REFUSAL_CODES: readonly TagRefusalCode[] = ["tag_empty", "tag_too_long", "too_many_tags"];

/** Narrow an unknown value (a parsed body's `code`) to a tag refusal code. */
export function asTagRefusalCode(value: unknown): TagRefusalCode | null {
  return TAG_REFUSAL_CODES.find((code) => code === value) ?? null;
}

/**
 * The tag a typed text stands for: edges trimmed, every run of whitespace inside —
 * line breaks included — collapsed to one space, letters lowercased, and the text
 * brought to one Unicode form (NFC), so "é" typed as one character or as "e" plus an
 * accent is the same tag. Nothing else is touched: a comma, a "#" or an emoji stays
 * part of the one tag. Lowercasing ignores the locale, so a browser and a server
 * always reach the same tag.
 */
export function normalizeTag(raw: string): string {
  return raw.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase();
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The tag's length as a person counts it: an emoji or a flag is one character. */
export function tagLength(tag: string): number {
  let count = 0;
  for (const _ of graphemes.segment(tag)) count += 1;
  return count;
}

/** Check one already-normalised tag on its own. */
export function checkTag(tag: string): TagRefusalCode | null {
  if (tag === "") return "tag_empty";
  if (tagLength(tag) > TAG_LENGTH_MAX) return "tag_too_long";
  return null;
}

export type TagSetCheck = { ok: true; tags: string[] } | { ok: false; code: TagRefusalCode };

/**
 * A whole set as an agent passes it: every tag normalised and checked, repeats
 * collapsed keeping the first place, and only then the count compared with the limit.
 * One bad tag refuses the whole set.
 */
export function checkTagSet(raw: readonly string[]): TagSetCheck {
  const tags: string[] = [];
  for (const text of raw) {
    const tag = normalizeTag(text);
    const refusal = checkTag(tag);
    if (refusal !== null) return { ok: false, code: refusal };
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (tags.length > TAGS_MAX) return { ok: false, code: "too_many_tags" };
  return { ok: true, tags };
}

export type TagFilterCheck = { ok: true; tags: string[] } | { ok: false; code: "tag_empty" | "tag_too_long" };

/**
 * A list_projects filter: each tag normalised and checked like a tag being set, repeats
 * collapsed. Unlike a set it has no count limit — more wanted tags than a project can
 * carry is just a filter nothing passes.
 */
export function checkTagFilter(raw: readonly string[]): TagFilterCheck {
  const tags: string[] = [];
  for (const text of raw) {
    const tag = normalizeTag(text);
    const refusal = checkTag(tag);
    if (refusal === "tag_empty" || refusal === "tag_too_long") return { ok: false, code: refusal };
    if (!tags.includes(tag)) tags.push(tag);
  }
  return { ok: true, tags };
}

/** What the agent is told when a list filter is refused — nothing changes, so no "Nothing was changed". */
export function tagFilterRefusalMessage(code: "tag_empty" | "tag_too_long"): string {
  return code === "tag_empty"
    ? "A tag can't be empty. Pass each tag to filter by as non-empty text."
    : `A tag can be ${TAG_LENGTH_MAX} characters at most, so no project carries a longer one.`;
}

/** Whether a project carries every wanted tag (the filter is "all at once"). */
export function tagsMatch(projectTags: readonly string[], wanted: readonly string[]): boolean {
  return wanted.every((tag) => projectTags.includes(tag));
}

/** What the agent is told when tags are refused — the panel says the same. */
export function tagRefusalMessage(code: TagRefusalCode): string {
  switch (code) {
    case "tag_empty":
      return "A tag can't be empty. Nothing was changed.";
    case "tag_too_long":
      return `A tag can be ${TAG_LENGTH_MAX} characters at most. Nothing was changed.`;
    case "too_many_tags":
      return `A project can have up to ${TAGS_MAX} tags. Nothing was changed.`;
  }
}

/**
 * Tags as the agent reads them: each in double quotes, so a comma inside one tag never
 * reads as two tags.
 */
export function quoteTags(tags: readonly string[]): string {
  return tags.map((tag) => JSON.stringify(tag)).join(", ");
}

/** What the agent is told after a replacement: the set the project now carries. */
export function tagsSetMessage(project: string, tags: readonly string[]): string {
  return tags.length === 0 ? `Removed all tags from ${project}.` : `Tags of ${project} are now: ${quoteTags(tags)}.`;
}

/** The answer when a list filter leaves nothing. */
export function noTaggedProjectsMessage(tags: readonly string[]): string {
  return `No projects carry all of these tags: ${quoteTags(tags)}.`;
}

/** How a project's tags read in a project list line (empty set said explicitly). */
export function tagsLabel(tags: readonly string[]): string {
  return tags.length === 0 ? "none" : quoteTags(tags);
}

