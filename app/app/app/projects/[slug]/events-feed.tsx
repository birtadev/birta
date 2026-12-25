"use client";

import { panelPath } from "@/lib/panel/path";
import { Plural, Trans } from "@lingui/react/macro";
import Link from "next/link";
import { Fragment, useState } from "react";

import { NameOrKey } from "@/components/name-or-key";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { formatDayUtc, formatTimeUtc } from "@/lib/format";
import { isEventsResponse } from "@/lib/projects/events-response";
import { cn } from "@/lib/utils";
// Type-only import: erased at build time, pulls nothing server-side into the bundle.
import type { SerializedEvent as FeedEvent } from "@/lib/projects/events";
// A pure module: the ordering rule the feed and its cursor share, and nothing else.
import { keyOf } from "@/lib/projects/feed-cursor";

interface EventsFeedProps {
  slug: string;
  // The project's review link — where a row of messages leads; null
  // when there is no version for it to open, and the row falls back to Versions.
  reviewUrl: string | null;
  initialEvents: FeedEvent[];
  initialCursor: string | null;
}

/**
 * A row's stable identity. Built from the same `keyOf` the cursor is, so a fifth kind
 * cannot be given a key here and forgotten there — the two would then disagree about
 * what a row IS, and a cursor that failed to round-trip would show up as a list that
 * repeats itself rather than as an error.
 *
 * The day matters for the two collapsed kinds — one form has a row per day — so the
 * timestamp joins the key here, where the cursor carries it separately.
 */
function eventKey(event: FeedEvent): string {
  return `${event.kind}:${event.at}:${String(keyOf(event))}`;
}

/**
 * Where a row leads. Every row goes somewhere, and it is where the
 * thing itself lives rather than a page about it: a day's leads to the Leads tab
 * filtered by that form, messages to the project's review link,
 * publishes to Versions, a grant to the access block on Settings.
 */
function eventHref(event: FeedEvent, base: string, reviewUrl: string | null): string {
  switch (event.kind) {
    case "leads":
      return `${base}/leads?form=${encodeURIComponent(event.formKey)}`;
    case "access":
      return `${base}/settings#access`;
    case "remarks":
      return reviewUrl ?? `${base}/versions`;
    case "version":
      return `${base}/versions`;
  }
}

// A newly loaded page arrives row by row instead of landing whole — the same
// entrance every "Load more" batch gets. Rows already on screen
// carry none of this, so the first render animates nothing.
const ENTER_CLASS =
  "transition-[opacity,translate] duration-300 ease-out-quint starting:opacity-0 motion-safe:starting:translate-y-2 motion-reduce:[transition-delay:0ms]!";

/** Stagger step for an entering row, capped so a long page does not trail on. */
function enterDelay(position: number): string {
  return `${Math.min(position, 8) * 40}ms`;
}

/** Group consecutive events (already newest-first) by their UTC day. */
function groupByDay(events: FeedEvent[]): { day: string; events: FeedEvent[] }[] {
  const groups: { day: string; events: FeedEvent[] }[] = [];
  for (const event of events) {
    const day = formatDayUtc(event.at);
    const last = groups.at(-1);
    if (last && last.day === day) last.events.push(event);
    else groups.push({ day, events: [event] });
  }
  return groups;
}

/** The day groups, each tagged with where it starts in the flat list of events. */
function groupsWithOffsets(
  events: FeedEvent[],
): { day: string; events: FeedEvent[]; start: number }[] {
  let start = 0;
  return groupByDay(events).map((group) => {
    const tagged = { ...group, start };
    start += group.events.length;
    return tagged;
  });
}

/** The version a row is about, set in mono — the owner reads it as an identifier. */
function Version({ n }: { n: number }): React.JSX.Element {
  return <span className="font-mono text-xs">v{n}</span>;
}

/**
 * What one row says. A row is a sentence, not a label beside a
 * cell: the feed is read down the page, and "Remarks · 4 · v10" left the reader to
 * assemble the event out of three fragments. A day's leads and a day's remarks are
 * counted, not listed: what they hold lives where the row points, and a feed that
 * reprinted a visitor's message would be a second place to read it.
 */
function EventRow({ event }: { event: FeedEvent }): React.JSX.Element {
  if (event.kind === "leads") {
    return (
      <span className="min-w-0 flex-1 truncate">
        <Trans>
          <Plural value={event.count} one="# lead" other="# leads" /> through{" "}
          <NameOrKey label={event.formLabel} fallback={event.formKey} />
        </Trans>
      </span>
    );
  }

  if (event.kind === "remarks") {
    return (
      <span className="min-w-0 flex-1 truncate">
        <Trans>
          <Plural value={event.count} one="# message" other="# messages" /> on{" "}
          <Version n={event.version} />
        </Trans>
      </span>
    );
  }

  if (event.kind === "access") {
    return (
      <span className="min-w-0 flex-1 truncate">
        <Trans>Access granted to {event.member}</Trans>
      </span>
    );
  }

  // A published version says what changed in it when whoever published it said so;
  // an empty description is not worth a dash trailing into nothing — and blank is
  // tested for rather than null, because a row written before the surfaces trimmed
  // can hold "".
  return (
    <span className="min-w-0 flex-1 truncate">
      {event.description !== null && event.description.trim() !== "" ? (
        <Trans>
          <Version n={event.version} /> published — {event.description}
        </Trans>
      ) : (
        <Trans>
          <Version n={event.version} /> published
        </Trans>
      )}
    </span>
  );
}

/**
 * The overview's events feed: what happened to the site, newest
 * first, grouped by day — versions going live, the leads that came in, the remarks
 * written on versions and the people let into the project.
 */
export function EventsFeed({
  slug,
  reviewUrl,
  initialEvents,
  initialCursor,
}: EventsFeedProps): React.JSX.Element {
  const [events, setEvents] = useState<FeedEvent[]>(initialEvents);
  const [cursor, setCursor] = useState<string | null>(initialCursor);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  // Index at which the most recently loaded page starts; 0 means the server's
  // first page, whose rows must not animate.
  const [revealedFrom, setRevealedFrom] = useState(0);
  const base = panelPath(`/projects/${slug}`);

  /** Fetch the page older than the cursor and append it. */
  async function showEarlier(): Promise<void> {
    if (cursor === null) return;
    setLoading(true);
    setError(false);
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(slug)}/events?before=${encodeURIComponent(cursor)}`,
      );
      if (!res.ok) throw new Error(`status ${res.status}`);
      const json: unknown = await res.json();
      if (!isEventsResponse(json)) throw new Error("unexpected events response shape");
      setRevealedFrom(events.length);
      setEvents((prev) => [...prev, ...json.events]);
      setCursor(json.nextCursor);
    } catch (_e: unknown) {
      setError(true);
      // The button goes with the failure. A cursor this page cannot continue from
      // — the shape of one held across a deploy — would otherwise be retried for ever
      // against an answer that never changes; reloading the page is what fixes it, and
      // the message says so.
      setCursor(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card variant="outline">
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">
            <Trans>Events</Trans>
          </h2>
          {/* The feed shows what happened; the actions on those versions live one
              tab over, so it points there instead of repeating them per row. */}
          <Link
            href={`${base}/versions`}
            className={buttonVariants({ variant: "ghost", size: "xs" })}
          >
            <Trans>All versions</Trans>
          </Link>
        </div>
      </CardHeader>

      <CardContent>
        {/* One continuous list with the day as a divider, not a frame per day: a
            box around every group turned a dozen events into a dozen cards and two
            screens of scrolling. */}
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>Nothing yet — publish the project and its story will start here.</Trans>
          </p>
        ) : (
          <div className="flex flex-col">
            {/* Key by the group's first event, not the day label: pagination can
                split one day across loads until the state merges. */}
            {groupsWithOffsets(events).map((group) => {
              const dayIsNew = revealedFrom > 0 && group.start >= revealedFrom;
              return (
                <Fragment key={group.events[0] ? eventKey(group.events[0]) : group.day}>
                  <div
                    className={cn(
                      "pt-4 pb-1 text-xs text-muted-foreground first:pt-0",
                      dayIsNew && ENTER_CLASS,
                    )}
                    style={
                      dayIsNew ? { transitionDelay: enterDelay(group.start - revealedFrom) } : undefined
                    }
                  >
                    {group.day}
                  </div>
                  <ul className="flex flex-col">
                    {group.events.map((event, i) => {
                      const index = group.start + i;
                      const isNew = revealedFrom > 0 && index >= revealedFrom;
                      return (
                        // No per-row icon: the sentence already says which kind of
                        // event a row is, and a glyph beside it would repeat it. The
                        // whole row is the link — every kind of row leads somewhere,
                        // so a separate action per row would repeat that too.
                        <li
                          key={eventKey(event)}
                          className={cn(
                            "border-t text-sm",
                            isNew && ENTER_CLASS,
                          )}
                          style={
                            isNew ? { transitionDelay: enterDelay(index - revealedFrom) } : undefined
                          }
                        >
                          <Link
                            href={eventHref(event, base, reviewUrl)}
                            // The review link opens on the version's own host, away
                            // from the panel, like every other way into a version.
                            {...(event.kind === "remarks" && reviewUrl !== null
                              ? { target: "_blank", rel: "noreferrer" }
                              : {})}
                            className="flex items-center gap-3 py-2.5 transition-colors hover:bg-muted/40"
                          >
                            <EventRow event={event} />
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                              {formatTimeUtc(event.at)}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </Fragment>
              );
            })}
          </div>
        )}

        {error && (
          <p className="mt-3 text-sm text-muted-foreground">
            <Trans>Could not load earlier events. Reload the page to try again.</Trans>
          </p>
        )}
        {cursor !== null && (
          <div className="mt-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void showEarlier()}
              disabled={loading}
            >
              {loading ? <Trans>Loading…</Trans> : <Trans>Show earlier</Trans>}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
