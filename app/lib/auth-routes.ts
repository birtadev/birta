// Which Better Auth route means what.
//
// Hooks in lib/auth.ts branch on the path of the request they are handed, and so do
// the rules about what may come out of one. The paths and those rules live here
// because they are plain facts about the library's routing table — testable without
// building an auth instance, and the first thing to re-check after an upgrade.

import { socialProviderOf } from "@/lib/auth-providers";
import { type SignInMethod } from "@/lib/product-events/events";

// The Better Auth endpoints this file hooks. Named because several hooks branch on
// them and a typo in one of those would simply stop firing rather than fail.
export const OTP_SEND_PATH = "/email-otp/send-verification-otp";
export const OTP_SIGN_IN_PATH = "/sign-in/email-otp";
export const PASSWORD_SIGN_IN_PATH = "/sign-in/email";
// The OAuth callback is a parameterised route, and hooks see the PATTERN, not the
// concrete path; which provider answered is in `ctx.params.id` (GitHub
// beside Google, so the pattern alone no longer names the way in).
export const SOCIAL_CALLBACK_PATH = "/callback/:id";
// The browser round trip is not the only way a provider can open an account: the
// same endpoint that starts it also accepts a ready id token and signs in on the
// spot. Our screen never uses that branch, but it is mounted and public, so every
// rule written for the callback has to hold here too.
export const SOCIAL_SIGN_IN_PATH = "/sign-in/social";

/** Whether this request is a sign-in through an identity provider, either shape. */
function isSocialSignIn(path: string | undefined): boolean {
  return path === SOCIAL_CALLBACK_PATH || path === SOCIAL_SIGN_IN_PATH;
}

/**
 * A password is issued to an account from outside the product and is never set up,
 * changed, recovered or shown inside it — so every endpoint Better Auth
 * opens for exactly that is closed. Without this, enabling `emailAndPassword` would
 * quietly publish a registration door and a password-reset flow the product has no
 * screen for, and `disableSignUp` alone would only cover the first of them.
 *
 * The `/email-otp/*` ones are the sharp end: the one-time code plugin is here to send
 * sign-in codes, but it also mounts a reset flow on the same codes — so anyone who can
 * read their own mailbox could give themselves a password, which is the one thing the
 * feature exists to keep out of the product.
 *
 * The list is the mounted routes of the installed version, not a guess; a test walks
 * what Better Auth actually mounts and fails if an upgrade opens a new one.
 */
export const CLOSED_PASSWORD_PATHS: ReadonlySet<string> = new Set([
  "/sign-up/email",
  "/request-password-reset",
  "/reset-password",
  "/reset-password/:token",
  "/change-password",
  "/email-otp/request-password-reset",
  "/email-otp/reset-password",
  // Deprecated alias of /email-otp/request-password-reset, mounted all the same.
  "/forget-password/email-otp",
]);

/**
 * Plugin doors the product does not have. The generic OAuth plugin's own: the
 * stack's own provider goes through the core social routes above, where the account
 * rules are hooked; the plugin mounts a second set of its own regardless, and a
 * sign-in through those would pass every one of the rules by — an unverified address
 * would open an account. So they are not there.
 */
export const CLOSED_PLUGIN_OAUTH_PATHS: ReadonlySet<string> = new Set([
  "/sign-in/oauth2",
  "/oauth2/callback/:providerId",
  "/oauth2/link",
  // The OAuth provider's own client management for signed-in people: chats register
  // through /oauth2/register (redirect-guarded) or a metadata document, and nothing in
  // the product creates or edits clients by hand.
  "/oauth2/create-client",
  "/oauth2/update-client",
]);

/**
 * Which way in a just-created session was opened by, or null for anything else.
 * `providerId` is what the request names as its provider — the callback's `:id`, or
 * the `provider` of a direct social sign-in — and only matters on those two paths.
 */
export function signInMethodForPath(path: string, providerId: unknown): SignInMethod | null {
  if (path === OTP_SIGN_IN_PATH) return "email_otp";
  if (path === PASSWORD_SIGN_IN_PATH) return "password";
  if (isSocialSignIn(path)) return socialProviderOf(providerId);
  return null;
}

/**
 * Whether an account may be born out of this request. An identity provider is the one
 * way in that can hand over an address it has not verified: Better Auth already refuses to attach
 * such an address to an existing account, but what it would still do is create a NEW
 * account on it, and an account here is identified by a verified address.
 * A confirmed code proves the address by itself, so the rule is the providers' alone.
 */
export function mayCreateAccount(
  path: string | undefined,
  emailVerified: boolean | undefined,
): boolean {
  if (!isSocialSignIn(path)) return true;
  return emailVerified === true;
}

/**
 * Which way in this request is, for the hooks that only see the request: the social
 * paths name their provider in the callback's `:id` or the direct call's body.
 */
export function signInMethodOf(ctx: { path: string; params?: unknown; body?: unknown }): SignInMethod | null {
  const fromParams =
    typeof ctx.params === "object" && ctx.params !== null && "id" in ctx.params ? ctx.params.id : undefined;
  const fromBody =
    typeof ctx.body === "object" && ctx.body !== null && "provider" in ctx.body ? ctx.body.provider : undefined;
  return signInMethodForPath(ctx.path, fromParams ?? fromBody);
}
