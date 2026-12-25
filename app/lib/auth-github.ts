// Who GitHub says signed in, reduced to what a sign-in needs.
//
// Better Auth's own GitHub provider takes the PUBLIC profile address when there is
// one and falls back to the primary only when there is none — so an owner whose public
// address differs from their primary would land in a different account than the one
// they already have, and an unverified primary would be swapped for whatever GitHub listed
// first. Here the account is identified by the primary address and by nothing else.

import type { GitHubSignInConfig } from "@/lib/config";
import type { GithubProfile } from "better-auth/social-providers";
import { logger } from "@/lib/logger";

const GITHUB_API = "https://api.github.com";

// How long one GitHub API read may take before the sign-in counts as failed (
// GitHub did not answer). Without it a GitHub that accepts the connection and never
// answers would leave the guest on a callback that never returns.
const GITHUB_API_TIMEOUT_MS = 10_000;

/** The slice of `GET /user` this product reads. */
interface GitHubProfile {
  id: number | string;
}

/** One entry of `GET /user/emails`. */
interface GitHubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

/**
 * What Better Auth expects back from a provider's `getUserInfo`. The account key is
 * GitHub's `accountSubject`, which reads `data.id`; `user` holds only local fields.
 */
interface ProviderUserInfo {
  user: { name: string; email: string | null; emailVerified: boolean };
  data: GithubProfile;
}

function isProfile(value: unknown): value is GitHubProfile {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    (typeof value.id === "number" || typeof value.id === "string")
  );
}

function isEmailList(value: unknown): value is GitHubEmail[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === "object" &&
        entry !== null &&
        "email" in entry &&
        typeof entry.email === "string" &&
        "primary" in entry &&
        typeof entry.primary === "boolean" &&
        "verified" in entry &&
        typeof entry.verified === "boolean",
    )
  );
}

/** One authenticated read of the GitHub API; null on any failure, which ends the sign-in. */
async function readGitHub(path: string, accessToken: string): Promise<unknown> {
  try {
    const response = await fetch(`${GITHUB_API}${path}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "birta",
      },
      signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
    });
    if (!response.ok) {
      logger.warn("auth.github.api_failed", { path, status: response.status });
      return null;
    }
    return await response.json();
  } catch (error: unknown) {
    logger.warn("auth.github.api_failed", {
      path,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * The primary address, only when GitHub calls it verified. No
 * other verified address stands in for it: a null here makes Better Auth answer
 * `email_not_found`, which the sign-in screen reads as "verify your primary address".
 */
export function primaryVerifiedEmail(emails: readonly GitHubEmail[]): string | null {
  const primary = emails.find((entry) => entry.primary);
  return primary?.verified === true ? primary.email : null;
}

/**
 * The key Better Auth stores this GitHub link under. Better Auth looks an existing link
 * up by this key BEFORE it looks at the address, so a bare GitHub user id would keep
 * leading into the old account after the owner changed their primary address — while
 * the account here is the address. With the address in the key,
 * a new primary address finds no link and is resolved by the address, like any first
 * sign-in; the old account stays as it was.
 */
export function githubAccountId(userId: number | string, email: string | null): string {
  return email === null ? String(userId) : `${String(userId)}:${email.toLowerCase()}`;
}

/**
 * The provider's `getUserInfo`: null when GitHub did not answer (a failed sign-in),
 * an empty address when it answered without a verified primary one.
 */
export async function githubUserInfo(token: { accessToken?: string }): Promise<ProviderUserInfo | null> {
  if (!token.accessToken) return null;
  const profile = await readGitHub("/user", token.accessToken);
  if (!isProfile(profile)) return null;
  const emails = await readGitHub("/user/emails", token.accessToken);
  if (!isEmailList(emails)) return null;
  const email = primaryVerifiedEmail(emails);
  return {
    user: {
      // GitHub's name and avatar are deliberately not taken: the account is
      // the address, and a name would start signing versions on the owner's behalf.
      name: "",
      email,
      emailVerified: email !== null,
    },
    // The provider keys the link by the profile's id, so that is where our key goes.
    // The whole /user answer is a GithubProfile; only its id was checked above.
    data: { ...profile, id: githubAccountId(profile.id, email) } as unknown as GithubProfile,
  };
}

/** Better Auth's provider entry for GitHub. */
export function githubProvider(config: GitHubSignInConfig): {
  clientId: string;
  clientSecret: string;
  disableDefaultScope: true;
  scope: string[];
  getUserInfo: typeof githubUserInfo;
} {
  return {
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    // Only the address list: the default `read:user` would ask for the private profile
    // we never take. `/user` still answers the id to a token without it.
    disableDefaultScope: true,
    scope: ["user:email"],
    getUserInfo: githubUserInfo,
  };
}
