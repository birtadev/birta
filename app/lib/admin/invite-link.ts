// Invite links. An admin issues one when creating an account or from
// the record's menu; issuing replaces the account's previous link. The link is shown to
// the admin once and, where the stack has mail, mailed to the person. Only the hash of
// its token is stored, and using it deletes the row — once, and only before it expires.

import { createHash, randomBytes } from "node:crypto";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { and, eq, gt } from "drizzle-orm";

import { getAuthConfig, getCompanyConfig, mailEnabled } from "@/lib/config";
import { getDb, type Db } from "@/lib/db";
import { inviteLink, user } from "@/lib/db/schema";
import { renderInvite } from "@/lib/email/invite";
import { makeDeliverer } from "@/lib/notifications/deliver";
import { accountRecipient } from "@/lib/notifications/recipients";
import { errorMessage, logQuietly } from "@/lib/logger";

/** Where an invite link leads: a page that asks for one press before using it. */
export const INVITE_PATH = "/invite";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The stored form of a token. */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** How issuing ended. */
export type IssueInviteOutcome =
  // `mailed`: the stack has mail and the email went out; false on a stack without mail
  // or when sending failed — the admin then passes the link on by hand.
  | { kind: "issued"; url: string; mailed: boolean; mailEnabled: boolean }
  | { kind: "gone" };

/** Write a fresh link for the account, replacing its previous one; returns the token. */
export async function writeInviteLink(db: Db | Tx, userId: string, adminEmail: string, now: Date = new Date()): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const values = {
    userId,
    tokenHash: hashInviteToken(token),
    expiresAt: new Date(now.getTime() + getAuthConfig().AUTH_INVITE_LINK_TTL_SECONDS * 1000),
    issuedByEmail: adminEmail,
    createdAt: now,
  };
  await db
    .insert(inviteLink)
    .values(values)
    .onConflictDoUpdate({ target: inviteLink.userId, set: values });
  return token;
}

/** The address the link is used at. */
export function inviteUrl(token: string): string {
  return `${getAuthConfig().BETTER_AUTH_URL.replace(/\/+$/, "")}${INVITE_PATH}/${token}`;
}

/** Issue a link for the account and mail it where the stack has mail. */
export async function issueInviteLink(userId: string, adminEmail: string): Promise<IssueInviteOutcome> {
  const [row] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1);
  if (row === undefined) return { kind: "gone" };
  const url = inviteUrl(await writeInviteLink(getDb(), userId, adminEmail));
  const withMail = mailEnabled();
  return { kind: "issued", url, mailed: withMail && (await mailInvite(userId, url)), mailEnabled: withMail };
}

/** Send the invitation email; false when it did not go out. */
async function mailInvite(userId: string, url: string): Promise<boolean> {
  try {
    const recipient = await accountRecipient(userId);
    if (recipient === null) return false;
    return await makeDeliverer()(
      recipient,
      renderInvite({
        productName: getCompanyConfig().COMPANY_PRODUCT_NAME,
        url,
        i18n: getI18nInstance(recipient.locale),
      }),
      { kind: "invite_link" },
    );
  } catch (error: unknown) {
    // The link is already in the admin's window; an email that did not go is told there.
    logQuietly("warn", "admin.invite_mail_failed", { userId, error: errorMessage(error) });
    return false;
  }
}

/** The account a live, unexpired token opens — using it up, so it works exactly once. */
export async function consumeInviteToken(token: string, now: Date = new Date()): Promise<string | null> {
  const [used] = await getDb()
    .delete(inviteLink)
    .where(and(eq(inviteLink.tokenHash, hashInviteToken(token)), gt(inviteLink.expiresAt, now)))
    .returning({ userId: inviteLink.userId });
  return used?.userId ?? null;
}
