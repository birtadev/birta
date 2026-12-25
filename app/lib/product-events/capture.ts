/**
 * The door product events leave through. What hears them is the version's
 * own business (extensions/events): an instance has no listener.
 *
 * Nothing here is awaited by its caller and nothing here throws.
 */

import { events } from "@/extensions/events";
import { errorMessage, logQuietly } from "@/lib/logger";

import type { EventSurface, ProductEventName } from "./names";

/**
 * Labels an event may carry. Facts and service labels only: no site or file
 * contents, no submitted values, no address of an owner or a visitor. What names
 * the account to a human is not a label at all — it belongs to the person, and
 * travels in its own field; see PersonProperties.
 */
export type EventProperties = Record<string, string | number | boolean>;

/**
 * What an event writes onto the account it belongs to, rather than onto itself.
 *
 * The address is a property of the person, not a fact about an action: one copy per
 * account that a later event overwrites, instead of the same string repeated on
 * every event and frozen at the moment each one was sent. An analytics service applies `$set`
 * during ingestion and does not keep it on the stored event, so the address reaches
 * the profile without any event ever carrying it as a label — which is what lets the
 * closed vocabulary above stay closed.
 *
 * Only the sign-in pair fills this in (see events.ts).
 */
export interface PersonProperties {
  email: string;
}

/** What acted and where from — the two labels every event carries. */
export interface EventActor {
  userId: string;
  surface: EventSurface;
}

/** One event as a caller states it, before the sink's own labels are added. */
export interface ProductEvent<Name extends string = ProductEventName> {
  name: Name;
  /** The account the action belongs to; every event in this set has one. */
  userId: string;
  surface: EventSurface;
  properties?: EventProperties;
  /** Written onto the account rather than onto this event; see PersonProperties. */
  person?: PersonProperties;
}

/**
 * Describe an action that has to be read up before it can be reported — a count, a
 * "was this the first" — without the reading being able to break it. Returns
 * immediately and swallows everything: the label is what a failed query costs, never
 * the action, which is the whole contract of this module.
 *
 * Use this wherever a label needs a query. A capture with labels already in hand
 * calls the event function directly; it cannot throw either.
 */
export function reportQuietly(describe: () => Promise<void>): void {
  void (async () => {
    try {
      await describe();
    } catch (error: unknown) {
      // Quietly: this runs on nobody's stack, so an exception escaping it — the logger
      // reads config of its own — would be an unhandled rejection rather than a report.
      logQuietly("warn", "product_events.report_failed", { error: errorMessage(error) });
    }
  })();
}

/** Record one product event. Returns immediately; an event nobody listens to costs nothing. */
export function captureProductEvent(event: ProductEvent): void {
  events.capture(event);
}
