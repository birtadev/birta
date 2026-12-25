import { Trans } from "@lingui/react/macro";

import { type LeadEntry } from "@/lib/publish";

import { PANEL_LOCALE } from "@/lib/format";
import { leadValueText } from "@/lib/leads/value-text";

/**
 * One submitted value as the owner reads it. The panel renders this
 * itself rather than reusing the agent-facing rendering: a consent is a word in the
 * owner's language, and a date is the day they would write, not the ISO label the
 * markup submitted.
 *
 * What a value says is `leadValueText`'s — shared with the leads digest email, so the card
 * and the mail cannot word the same lead differently. What is left here is the two things
 * a line of an email has no use for: the consent's word, which belongs to a catalog, and
 * the styling each type reads best in.
 */
export function LeadValue({ entry }: { entry: LeadEntry }): React.JSX.Element {
  if (typeof entry.value === "boolean") {
    return entry.value ? (
      <span className="text-sm">
        <Trans>yes</Trans>
      </span>
    ) : (
      <span className="text-sm text-muted-foreground">
        <Trans>no</Trans>
      </span>
    );
  }

  if (entry.type === "long_text" && typeof entry.value === "string") {
    // Kept as written: a message the visitor typed with line breaks reads as one
    // paragraph otherwise.
    return <span className="text-sm whitespace-pre-line">{entry.value}</span>;
  }

  return (
    <span className={entry.type === "number" ? "text-sm tabular-nums" : "text-sm"}>
      {leadValueText(PANEL_LOCALE, entry)}
    </span>
  );
}
