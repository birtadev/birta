// Waiting for something that may never answer.
//
// Three places in this product hand work to something outside it and cannot be left
// holding the result for ever: a mail provider that accepts a connection and goes
// quiet, a background pass built out of those sends, and the chain of messages owed to
// people who were just let into a project. Each wants a different thing on expiry — a
// throw, a log line, a skipped link — so what is shared is the waiting, not the answer.
//
// Nothing here CANCELS the work. There is nothing in a provider interface or a query
// to cancel it with, so an expired promise is abandoned rather than aborted, and the
// point is only that the caller is released: bounded waits are what make a pass finite
// and a queue drainable.

/** What a wait comes back with when the work did not answer in time. */
export const DEADLINE = Symbol("deadline");

/**
 * The work, or `DEADLINE` when it took longer than `ms`. The timer is unreferenced and
 * always cleared, so a wait never holds the process open and a won race leaves nothing
 * pending behind it.
 */
export async function within<T>(work: Promise<T>, ms: number): Promise<T | typeof DEADLINE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<typeof DEADLINE>((resolve) => {
        timer = setTimeout(() => resolve(DEADLINE), ms);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
