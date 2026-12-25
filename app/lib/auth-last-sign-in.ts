// Which identity provider this browser last completed a sign-in with.
//
// A cookie the server writes when the sign-in completes, because that is the one moment
// that knows the sign-in worked: a press of the button, a refusal on the provider's page
// and a wrong code all leave it alone. It lives only in this browser — cleared data, a
// private window that closes, another device all start without it — and survives an
// explicit sign-out on purpose: the badge is for the person coming back.

import { type SocialProvider, socialProviderOf } from "@/lib/auth-providers";

/** Name of the cookie the sign-in hook writes the provider into. */
export const LAST_SIGN_IN_COOKIE = "birta_last_sign_in";

// The longest lifetime browsers honour for a cookie (400 days); a longer one is capped
// to it anyway, so this is "as long as the browser keeps anything".
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

/** Attributes for writing the provider through Better Auth's `ctx.setCookie`. */
export const LAST_SIGN_IN_COOKIE_ATTRIBUTES = {
  path: "/",
  maxAge: MAX_AGE_SECONDS,
  sameSite: "lax",
  httpOnly: true,
} as const;

/** Attributes that drop the cookie: a code or password sign-in took the badge away. */
export const LAST_SIGN_IN_COOKIE_EXPIRY = { path: "/", maxAge: 0, sameSite: "lax" } as const;

/** The provider the cookie names, or null when absent or not one of ours. */
export function lastSignInFromCookieValue(value: string | undefined): SocialProvider | null {
  return socialProviderOf(value);
}

/** Same, read off a raw Cookie header — what the auth hooks are handed. */
export function lastSignInFromCookies(header: string | null): SocialProvider | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === LAST_SIGN_IN_COOKIE) return lastSignInFromCookieValue(value.join("="));
  }
  return null;
}
