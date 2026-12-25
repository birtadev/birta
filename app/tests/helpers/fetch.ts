// A stand-in for the global fetch, built rather than cast.
//
// React adds `preconnect` to the type of `globalThis.fetch`, so a bare async function
// is not assignable to it — which is why `as unknown as typeof fetch` keeps appearing
// in tests. This builds the missing member instead, so a test can keep the
// type-checker. The responder takes the request, because most stubs answer by URL.

/** A fetch that answers each call from the request it was given. */
export function stubFetch(
  respond: (input: RequestInfo | URL, init?: RequestInit) => Response | Promise<Response>,
): typeof globalThis.fetch {
  return Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => respond(input, init),
    { preconnect: () => undefined },
  );
}
