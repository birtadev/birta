// What actually closes a digest window: a timer inside the server.
//
// There is no scheduler and no worker in this product, and a digest is the first
// thing in it that has to happen at a time rather than on a request. A timer in the
// process the app already runs is the whole of the new machinery: the claim is a
// single statement in the database, so several machines running this at once is
// correct rather than something to coordinate.
//
// Two consequences worth stating. A window closes on the first pass AFTER its time,
// never before, so NOTIFICATION_SWEEP_SECONDS is how late a digest can be. And a
// running sweep skips a tick while its previous pass is still going, so a slow
// provider makes digests later rather than stacking passes on top of each other.
//
// That last one holds WITHIN one sweep, not across a restart: stopping and starting
// again — a dev-server reload, a test — abandons the latch along with the timer, so a
// pass still in flight can be joined by a new one. Which is safe for the same reason
// several machines are: the claim is one statement, and two passes racing for a window
// means one of them gets the rows and the other gets nothing.

import { mentions } from "@/extensions/mentions";
import { getNotificationConfig } from "@/lib/config";
import { DEADLINE, within } from "@/lib/deadline";
import { errorMessage, logQuietly } from "@/lib/logger";

import { sweepDigests } from "./sweep";

// The interval, kept so a second call within this module instance is a no-op rather
// than a second timer. It does not survive a dev server re-evaluating the module — a
// fresh instance starts with a fresh `timer` and arms its own — and that is left
// alone: an extra pass is safe (see the note above), and a handle hung off globalThis
// to prevent it would be machinery in the deployed server for a reload that only
// happens on a developer's machine.
let timer: ReturnType<typeof setInterval> | null = null;
// How many passes are in flight. The timer does not await anything, so without this a
// pass slower than the interval would overlap the next one.
let running = 0;

// And the ceiling on that. A pass released by its deadline is still running, so with
// no ceiling a provider that has stopped answering altogether would collect one more
// abandoned pass every few minutes, each holding its own connections, for ever. Two:
// one working pass, and one spare so a single wedged send does not stop the rest.
// Beyond that the sweep waits — which is honest, because a provider that answers
// nothing is not a state more passes can improve.
const MAX_PASSES_IN_FLIGHT = 2;

// How long a pass may spend taking on new windows, in intervals. The pass stops at
// this by itself and leaves the rest for the next one, so it is finite by construction
// rather than by arithmetic over how slow a provider might be.
const PASS_BUDGET_INTERVALS = 3;

// And how many intervals before the latch is released whatever the pass is doing.
//
// The budget above cannot see inside a send, so this is the backstop: a call wedged
// below its own timeout would otherwise leave the promise pending, the latch set, and
// digests stopped for good on a server that looks perfectly healthy. The abandoned
// pass is left to finish or not — whatever it was sending is already claimed and no
// retry is owed — and the claim being a single statement is what makes
// overlapping passes safe.
const PASS_DEADLINE_INTERVALS = 6;

/** Run one pass, logging what it did and swallowing whatever it could not. */
async function pass(budgetMs: number, deadlineMs: number): Promise<void> {
  // Mentions of the agent left queued — a restart under a turn, or one that waited on
  // its thread — are picked up here. Not awaited and outside the latch:
  // a turn takes minutes, digests must not wait on it, and overlapping drains are safe
  // because each claim is one statement.
  mentions.sweep();
  if (running >= MAX_PASSES_IN_FLIGHT) {
    logQuietly("warn", "notifications.sweep_backed_up", { inFlight: running });
    return;
  }
  running += 1;
  try {
    // The pass stops itself at its budget; this is the backstop for the case the
    // budget cannot see — a single send wedged somewhere below its own timeout. Raced,
    // not cancelled: there is nothing to cancel a half-sent digest with, and the point
    // is only that the NEXT pass is allowed to run.
    const outcome = await within(sweepDigests(budgetMs), deadlineMs);
    if (outcome === DEADLINE) {
      logQuietly("error", "notifications.sweep_stuck", { afterMs: deadlineMs });
    } else if (outcome > 0) {
      // Digests, not windows: a window can close with nobody to tell.
      logQuietly("info", "notifications.sweep", { digests: outcome });
    }
  } catch (error: unknown) {
    logQuietly("error", "notifications.sweep_failed", { error: errorMessage(error) });
  } finally {
    running -= 1;
  }
}

/**
 * Start the background pass, unless this stack switched it off.
 *
 * Zero seconds means off, and that is what a test process and a plain `next dev` run
 * on: nothing should start a timer that mails people because a test imported a module.
 */
export function startDigestSweep(): void {
  // Read before the guard below, not after it: this call is the boot check that the
  // timings are readable at all, and a second `register()` returning early must not be
  // the thing that skips it.
  const { NOTIFICATION_SWEEP_SECONDS } = getNotificationConfig();
  if (timer !== null) return;
  if (NOTIFICATION_SWEEP_SECONDS === 0) return;
  const everyMs = NOTIFICATION_SWEEP_SECONDS * 1000;
  timer = setInterval(
    () => void pass(everyMs * PASS_BUDGET_INTERVALS, everyMs * PASS_DEADLINE_INTERVALS),
    everyMs,
  );
  // Unreferenced so the timer never keeps the process alive on its own: a server
  // shutting down should shut down, not wait out a quarter of an hour of intervals.
  timer.unref();
  logQuietly("info", "notifications.sweep_started", {
    everySeconds: NOTIFICATION_SWEEP_SECONDS,
  });
}

/**
 * Stop the pass. Returns whether there was one — which is also how a test asserts
 * that a stack with the pass switched off started nothing that would outlive it.
 */
export function stopDigestSweep(): boolean {
  // The count goes with it. A pass still in flight is owed nothing, and the choice is
  // between a restarted sweep that skips every tick until that pass happens to finish
  // — which is a sweep that never runs again — and one that may overlap it once. The
  // overlap is the safe half: see the note at the top.
  running = 0;
  if (timer === null) return false;
  clearInterval(timer);
  timer = null;
  return true;
}
