// One submitted value as a person reads it — the panel's lead card and the leads
// digest email both say it this way.
//
// Almost all of it is `formatLeadValue`'s, from @/lib/publish, which is what the
// agent's own answers print: a choice shows the words the visitor picked from, a
// number shows as written. Exactly one thing differs for a person, and that is why
// this exists — a date is the day they would write, not the ISO label the markup
// submitted.
//
// The one value that is a WORD is not here: "yes" and "no" belong to a catalog, so a
// caller holding a consent says it in its own language and hands the rest to this.

import { formatLeadValue, type LeadEntry } from "@/lib/publish";

import { formatDayIn } from "@/lib/format";

/**
 * A submitted value as a person reads it, in their language; a consent falls back to
 * the agent's wording.
 *
 * The language is asked for rather than assumed because a digest is written to one
 * person in one language: a message whose heading reads "16. Juni 2026"
 * and whose field reads "Jun 16, 2026" is one message in two formats.
 */
export function leadValueText(locale: string, entry: LeadEntry): string {
  if (entry.type === "date" && typeof entry.value === "string") {
    // A calendar date with no timezone: parsed at UTC midnight so the day the visitor
    // picked is the day shown, wherever it is read.
    return formatDayIn(locale, `${entry.value}T00:00:00Z`);
  }
  return formatLeadValue(entry);
}
