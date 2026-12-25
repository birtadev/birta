// The events-feed response as it crosses the API boundary — shared by the feed
// (fetch validation) and the route tests, so the shape can't drift.

// The readers come from the shared body module rather than being written again here:
// they take own properties only — a response may carry a key called "constructor",
// and reading through the prototype chain would hand back an inherited function as if
// it had been sent. That module depends on nothing, which is what lets this file be
// imported by the feed's client component.
import { bodyString, bodyValue } from "@/lib/publish/body";

import type { SerializedEvent } from "./events";

export interface EventsResponse {
  events: SerializedEvent[];
  // Opaque keyset cursor for the next (older) page; null when history is exhausted.
  nextCursor: string | null;
}

/** Whether a property is a string. */
function isString(value: unknown, key: string): boolean {
  return bodyString(value, key) !== null;
}

/** Whether a property is a number. */
function isNumber(value: unknown, key: string): boolean {
  return typeof bodyValue(value, key) === "number";
}

/**
 * Whether a property is a string or explicitly null — never merely absent. JSON has
 * no undefined, so a key that reads back as undefined was not sent.
 */
function isNullableString(value: unknown, key: string): boolean {
  const held: unknown = bodyValue(value, key);
  return held === null || typeof held === "string";
}

/**
 * Validate one event, by its kind — the four kinds carry different facts and
 * different tie-break keys (a version its sequence, a day of leads its form, a day of
 * remarks its version, a grant its row).
 */
function isEvent(value: unknown): value is SerializedEvent {
  // Anything that is not an object reads back undefined for every key, so the first
  // field is also the check that there is an object here at all.
  if (!isString(value, "at")) return false;
  // Through the same reader as every other field: the kind is what decides which
  // validator runs, so it is the last one that may come off the prototype chain.
  switch (bodyValue(value, "kind")) {
    case "version":
      return (
        isNumber(value, "seq") &&
        isNumber(value, "version") &&
        isNullableString(value, "description")
      );
    case "leads":
      return (
        isNumber(value, "count") &&
        isString(value, "formKey") &&
        isNullableString(value, "formLabel")
      );
    case "remarks":
      return isNumber(value, "count") && isNumber(value, "version");
    case "access":
      return isString(value, "id") && isString(value, "member");
    default:
      return false;
  }
}

/** Validate the response shape at the trust boundary (no `as` cast). */
export function isEventsResponse(v: unknown): v is EventsResponse {
  const events: unknown = bodyValue(v, "events");
  if (!Array.isArray(events)) return false;
  if (!isNullableString(v, "nextCursor")) return false;
  return events.every(isEvent);
}
