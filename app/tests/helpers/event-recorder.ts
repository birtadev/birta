// Record what the core tells the version's listener (extensions/events), in place of it.
//
// An event whose labels are already in hand is recorded synchronously, so a test asserts
// right after the action. A report that has to read a label first (reportQuietly) is
// deferred off the action's path: wait for it with drain()/quiet().

import { events as listener } from "@/extensions/events";
import type { ProductEvent } from "@/lib/product-events/capture";

/** How long a deferred report is given before a test calls it absent. */
const DEFERRED_DEADLINE_MS = 2_000;

/** One captured event; the surface stands among its labels. */
export interface RecordedEvent {
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}

/** The live recorder: what has arrived, and how to take it down again. */
export interface EventRecorder {
  events: RecordedEvent[];
  /** Event names in arrival order. */
  names: () => string[];
  /** The single event of that name; throws unless exactly one arrived. */
  only: (name: string) => RecordedEvent;
  /** Wait until this many events have arrived; throws if they never do. */
  drain: (count: number) => Promise<void>;
  /** Wait out any deferred report, for assertions about nothing arriving. */
  quiet: () => Promise<void>;
  stop: () => void;
}

/** Listen in place of the version until stopped. */
export function startEventRecorder(options: { ignore?: string[] } = {}): EventRecorder {
  const ignored = new Set(options.ignore ?? []);
  const events: RecordedEvent[] = [];
  const real = listener.capture;
  listener.capture = (event: ProductEvent): void => {
    if (ignored.has(event.name)) return;
    events.push({
      event: event.name,
      distinct_id: event.userId,
      properties: { ...event.properties, surface: event.surface },
    });
  };
  const arrived = (): string => events.map((e) => e.event).join(", ");
  return {
    events,
    names: () => events.map((e) => e.event),
    only: (name) => {
      const matching = events.filter((e) => e.event === name);
      const [first] = matching;
      if (matching.length !== 1 || first === undefined) {
        throw new Error(`expected one ${name}, got ${matching.length} (${arrived()})`);
      }
      return first;
    },
    drain: async (count) => {
      for (let waited = 0; waited < DEFERRED_DEADLINE_MS; waited += 10) {
        if (events.length >= count) return;
        await Bun.sleep(10);
      }
      throw new Error(`expected ${count} events, got ${events.length} (${arrived()})`);
    },
    // A fixed wait: the point is that the window a deferred report arrives in has passed.
    quiet: () => Bun.sleep(200),
    stop: () => {
      listener.capture = real;
    },
  };
}
