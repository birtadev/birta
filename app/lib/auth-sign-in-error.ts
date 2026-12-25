import { type SocialProvider, socialProviderOf } from "@/lib/auth-providers";

/**
 * How a sign-in that failed off-site says so when the browser comes back.
 *
 * Signing in through Google or GitHub leaves the page entirely, so there is no component state
 * left to put the message in: the only thing that survives the round trip is the
 * address the provider is told to return to. The login page reads the marker and the
 * form opens on the email step with the message, exactly as if the owner had never
 * left.
 *
 * Our own marker rather than Better Auth's `error` param: that one carries the
 * library's vocabulary and appears on the same URL, while this one says only which
 * provider's button did not work out. The library's param is still read for one thing:
 * whether the provider answered without a verified primary address.
 */

export const SIGN_IN_ERROR_PARAM = "authError";

/**
 * What Better Auth appends when the provider answered with no address to identify the
 * account by. GitHub's user info returns none unless the primary address is verified
 * (lib/auth-github.ts), so for GitHub this reads "no verified primary address".
 */
const MISSING_EMAIL_ERROR = "email_not_found";

/**
 * Params the login page owns and a chat's parked authorize request must not be
 * handed back (lib/mcp/oauth-resume.ts): ours, and the ones Better Auth appends to
 * the return address when a social sign-in fails.
 */
export const SIGN_IN_ERROR_PARAMS: readonly string[] = [
  SIGN_IN_ERROR_PARAM,
  "error",
  "error_description",
];

/**
 * Where an auth request that failed with no return address of its own lands. It has
 * none when the OAuth state row it rode in has been swept as expired, and Better Auth
 * would otherwise show its own bare error page, which has no way back to the form.
 *
 * Deliberately without the marker: this fallback is not Google's alone. Better Auth
 * reads the same setting for its generic error page, which a chat's authorize request
 * reaches when its registration is not one the server knows — and naming Google there
 * would explain a chat's problem with a way in the owner may never have used. Every
 * Google failure that still has its state carries the marker in the return address the
 * form named, so what is lost here is the message on an expired state, not on a
 * refusal. An owner already signed in is sent on to the panel by the page itself.
 */
export const SIGN_IN_ERROR_FALLBACK_URL = "/login";

/** A return to /login from a provider sign-in that did not work out. */
export interface SocialSignInFailure {
  provider: SocialProvider;
  /** The provider answered, but without a verified primary address (GitHub only). */
  unverifiedEmail: boolean;
}

/** The failure this visit to /login is the return from, or null on an ordinary visit. */
export function socialSignInFailure(
  searchParams: Record<string, string | string[] | undefined>,
): SocialSignInFailure | null {
  const provider = socialProviderOf(searchParams[SIGN_IN_ERROR_PARAM]);
  if (provider === null) return null;
  return {
    provider,
    unverifiedEmail: provider === "github" && searchParams.error === MISSING_EMAIL_ERROR,
  };
}

/**
 * The failure to show, given which providers this stack offers. The marker is a query
 * parameter anyone can type, so a provider the screen never showed is not announced
 * as having failed.
 */
export function offeredSignInFailure(
  searchParams: Record<string, string | string[] | undefined>,
  enabled: Readonly<Record<SocialProvider, boolean>>,
): SocialSignInFailure | null {
  const failure = socialSignInFailure(searchParams);
  return failure !== null && enabled[failure.provider] ? failure : null;
}

/**
 * The address a provider is told to send a failed sign-in back to: this very login page,
 * every parameter it was opened with kept, plus the marker naming the provider.
 *
 * The markers of a PREVIOUS failure are dropped first, so a second attempt from the
 * page that reported the first does not come back carrying both.
 */
export function socialErrorReturnTo(currentUrl: string, provider: SocialProvider): string {
  const url = new URL(currentUrl);
  for (const param of SIGN_IN_ERROR_PARAMS) url.searchParams.delete(param);
  url.searchParams.set(SIGN_IN_ERROR_PARAM, provider);
  return `${url.pathname}${url.search}`;
}
