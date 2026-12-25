"use client";

import { useEffect } from "react";

const BANNED_CODE = "account_banned";
const BANNED_PATH = "/banned";

/**
 * Takes a person banned while the panel is open to the ban page on their next action.
 * Every panel action is a fetch to our own API, and a banned account's every one is
 * refused with the same code, so watching the answers here covers all of them without each
 * control learning about bans. The action itself was not performed.
 */
export function BanWatch(): null {
  useEffect(() => {
    const original = window.fetch;
    const watched = async (...args: Parameters<typeof fetch>): Promise<Response> => {
      const response = await original(...args);
      if (response.status === 403 && sameOriginApi(args[0])) {
        const body: unknown = await response
          .clone()
          .json()
          .catch(() => null);
        if (typeof body === "object" && body !== null && "code" in body && body.code === BANNED_CODE) {
          window.location.assign(BANNED_PATH);
        }
      }
      return response;
    };
    // Carries over whatever the runtime hangs on fetch itself, so the type stays fetch's.
    window.fetch = Object.assign(watched, original);
    return () => {
      window.fetch = original;
    };
  }, []);
  return null;
}

/** Whether the request went to this origin's API — someone else's 403 is not our ban. */
function sameOriginApi(input: Parameters<typeof fetch>[0]): boolean {
  const raw = input instanceof Request ? input.url : input.toString();
  const url = new URL(raw, window.location.href);
  return url.origin === window.location.origin && url.pathname.startsWith("/api/");
}
