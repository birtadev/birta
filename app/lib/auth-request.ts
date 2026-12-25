import { headers } from "next/headers";
import { cache } from "react";

import { type Auth, getAuth } from "@/lib/auth";

export type RequestSession = Awaited<ReturnType<Auth["api"]["getSession"]>>;

/**
 * One session verification per request, shared across the render tree: the root
 * layout reads it for the analytics identity and the page below it reads it
 * again for its own branching. Server Components only — route handlers hold the
 * request themselves and call getAuth() directly.
 */
export const getRequestSession = cache(async (): Promise<RequestSession> => {
  // headers() must come first: it marks the caller dynamic, so the env-less
  // `next build` never reaches the env-validating getAuth().
  const requestHeaders = await headers();
  return getAuth().api.getSession({ headers: requestHeaders });
});
