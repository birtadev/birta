// Date labels. Two shapes, and the difference is whether anything hydrates.
//
// The PANEL's are fixed en-US + UTC, which keeps the server render and the client
// render identical; per-language dates there are a follow-up alongside the locale work.
// Mail has no hydration and is written to one person in one language, so a digest reads
// its dates in the language the rest of the message is in.
//
// UTC in both: the day a lead arrived and the day the feed files it under have to be
// the same day, whoever is reading.

/** A calendar-day label in a given language: "Jun 16, 2026". */
export function formatDayIn(locale: string, at: Date | string): string {
  return new Date(at).toLocaleDateString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** A time-of-day label in a given language; 24-hour everywhere: "10:12". */
export function formatTimeIn(locale: string, at: Date | string): string {
  return new Date(at).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  });
}

// The language the panel's dates are written in, named so a caller can say it is
// asking for the panel's rather than passing a string that looks arbitrary.
export const PANEL_LOCALE = "en-US";

/** The panel's calendar-day label, fixed to en-US so a hydration cannot disagree. */
export function formatDayUtc(at: Date | string): string {
  return formatDayIn(PANEL_LOCALE, at);
}

/**
 * The day of a project's last update as the lists show it: "today" and "yesterday" come
 * back as keys, since their words belong to the interface; the year only when it is another.
 */
export function listDay(locale: string, at: string, now: string): string {
  const day = at.slice(0, 10);
  if (day === now.slice(0, 10)) return "today";
  if (day === new Date(Date.parse(now) - DAY_MS).toISOString().slice(0, 10)) return "yesterday";
  return new Date(at).toLocaleDateString(locale, {
    year: day.slice(0, 4) === now.slice(0, 4) ? undefined : "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** The panel's time-of-day label, fixed for the same reason. */
export function formatTimeUtc(at: Date | string): string {
  return formatTimeIn(PANEL_LOCALE, at);
}

/**
 * How long ago something happened, as a unit and a count rather than a sentence:
 * the sentence is a translated one, so it is built in the component with the
 * plural macro instead of being assembled here.
 */
export type Elapsed = { unit: "now" | "minutes" | "hours" | "days"; value: number };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Bucket an instant into the coarsest unit that still says something useful. */
export function elapsedSince(at: Date | string, now: Date = new Date()): Elapsed {
  // A clock skew between the writer and the reader can put the stamp slightly in the
  // future; that reads as "just now", not as a negative age.
  const ms = Math.max(0, now.getTime() - new Date(at).getTime());
  if (ms < MINUTE_MS) return { unit: "now", value: 0 };
  if (ms < HOUR_MS) return { unit: "minutes", value: Math.floor(ms / MINUTE_MS) };
  if (ms < DAY_MS) return { unit: "hours", value: Math.floor(ms / HOUR_MS) };
  return { unit: "days", value: Math.floor(ms / DAY_MS) };
}
