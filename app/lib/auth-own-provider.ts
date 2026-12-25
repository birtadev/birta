// The stack's own provider: an OAuth 2.0 / OpenID Connect provider the stack describes by
// its endpoints (lib/config.ts), wired through Better Auth's generic OAuth plugin.
//
// The plugin registers the provider among the core social providers, so the round trip
// runs over the same two routes as Google and GitHub — `/sign-in/social` and
// `/callback/:id` — and every rule hooked to those routes holds without being restated.

import type { GenericOAuthConfig } from "better-auth/plugins";

import { ownProvider } from "@/extensions/own-provider";
import type { OwnProviderConfig } from "@/lib/config";
import type { Locale } from "@/lib/locale/locales";
import { logger } from "@/lib/logger";

/** Whether the sign-in screen in this language offers the provider. */
export function ownProviderOffered(
  config: OwnProviderConfig | null,
  locale: Locale,
): config is OwnProviderConfig {
  return config !== null && ownProvider.offered(locale);
}

/**
 * What of the provider's profile becomes the account. Only whether the address is
 * verified: the name and the avatar are deliberately not taken, as with GitHub — the
 * account is the address, and a name would start signing versions on the owner's behalf.
 *
 * Some providers send the answer as text, and some send none: the stack's settings say
 * whether that is enough. A plain "no" never is.
 */
export function ownProviderUser(
  profile: Record<string, unknown>,
  requireVerifiedEmail: boolean,
): {
  name: string;
  image: undefined;
  emailVerified: boolean;
} {
  const verified = profile.email_verified ?? !requireVerifiedEmail;
  return { name: "", image: undefined, emailVerified: String(verified).toLowerCase() === "true" };
}

/**
 * The provider's own id for the account: `id`, or `sub` when it answers OIDC-style.
 * The profile reader already refuses one with neither, so a link is never keyed on
 * nothing; Better Auth 1.7 no longer picks between the two itself.
 */
export function ownProviderSubject({ profile }: { profile: { id?: unknown; sub?: unknown } }): string {
  return String(profile.id ?? profile.sub);
}

/** The fields a provider names a refusal with; never a token or a profile value. */
function refusal(body: unknown): Record<string, unknown> {
  const fields = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return {
    error: fields.error,
    errorCode: fields.error_code,
    errorDescription: fields.error_description,
    fields: Object.keys(fields),
  };
}

const PROFILE_TIMEOUT_MS = 10_000;

/**
 * Reads the profile, and says in the log why there is none. The plugin's own reader
 * keeps silent, and a provider that answers a refused exchange with 200 and an error
 * body then looks like a profile that failed to load — with nothing to tell which.
 */
async function ownProviderProfile(
  tokens: { accessToken?: string; raw?: unknown },
  userInfoUrl: string,
): Promise<Record<string, unknown> | null> {
  if (!tokens.accessToken) {
    logger.error("auth.own_provider.exchange_refused", refusal(tokens.raw));
    return null;
  }
  let response: Response;
  try {
    response = await fetch(userInfoUrl, {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
      signal: AbortSignal.timeout(PROFILE_TIMEOUT_MS),
    });
  } catch (error: unknown) {
    logger.error("auth.own_provider.profile_unreachable", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
  const profile: unknown = await response.json().catch(() => null);
  const fields = profile && typeof profile === "object" ? (profile as Record<string, unknown>) : {};
  if (!response.ok || (fields.id ?? fields.sub) == null) {
    logger.error("auth.own_provider.profile_refused", { status: response.status, ...refusal(profile) });
    return null;
  }
  return fields;
}

/** The generic OAuth plugin's entry for the stack's own provider. */
export function ownProviderEntry(config: OwnProviderConfig, baseUrl: string): GenericOAuthConfig {
  return {
    providerId: ownProvider.id,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    authorizationUrl: config.authorizationUrl,
    tokenUrl: config.tokenUrl,
    userInfoUrl: config.userInfoUrl,
    scopes: config.scopes,
    // The plugin would otherwise name its own callback route; pinned to the core one,
    // which is the address registered with the provider and the one the hooks watch.
    redirectURI: new URL(`/api/auth/callback/${ownProvider.id}`, baseUrl).toString(),
    // Better Auth sends the code verifier on the exchange either way, so the challenge
    // goes out with the authorize request too: a verifier with nothing behind it is
    // what a strict provider refuses, and one without PKCE ignores both.
    pkce: true,
    getUserInfo: async (tokens) =>
      (await ownProviderProfile(tokens, config.userInfoUrl)) as Awaited<
        ReturnType<NonNullable<GenericOAuthConfig["getUserInfo"]>>
      >,
    accountSubject: ownProviderSubject,
    mapProfileToUser: (profile) => ownProviderUser(profile, config.requireVerifiedEmail),
  };
}
