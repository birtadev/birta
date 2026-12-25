// Banning and lifting a ban. The ban row is the state: inserting it
// once is what makes a ban apply once and mail once however many admins press at a time,
// and deleting it is the lift. The ban mail goes only from the insert that won.

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { eq } from "drizzle-orm";

import { links } from "@/extensions/links";
import { getCompanyConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { accountBan, user } from "@/lib/db/schema";
import { renderAccountBanned } from "@/lib/email/account-banned";
import { errorMessage, logQuietly } from "@/lib/logger";
import { makeDeliverer } from "@/lib/notifications/deliver";
import { accountRecipient } from "@/lib/notifications/recipients";

/** How a ban ended. */
export type BanOutcome = { kind: "banned" } | { kind: "already" } | { kind: "admin" } | { kind: "gone" };

/** Ban the account, mailing its owner when this press is the one that banned it. */
export async function banAccount(userId: string, adminEmail: string): Promise<BanOutcome> {
  const db = getDb();
  const [target] = await db.select({ isAdmin: user.isAdmin }).from(user).where(eq(user.id, userId)).limit(1);
  if (target === undefined) return { kind: "gone" };
  // An admin cannot be banned.
  if (target.isAdmin) return { kind: "admin" };
  const inserted = await db
    .insert(accountBan)
    .values({ userId, bannedByEmail: adminEmail })
    .onConflictDoNothing()
    .returning({ userId: accountBan.userId });
  if (inserted.length === 0) return { kind: "already" };
  if (!(await mailBan(userId))) {
    await db.update(accountBan).set({ emailFailed: true }).where(eq(accountBan.userId, userId));
  }
  return { kind: "banned" };
}

/** Lift the ban; lifting a lifted one changes nothing. No mail. */
export async function liftBan(userId: string): Promise<void> {
  await getDb().delete(accountBan).where(eq(accountBan.userId, userId));
}

/** Send the ban mail; true when it went or the account is gone. */
async function mailBan(userId: string): Promise<boolean> {
  try {
    const recipient = await accountRecipient(userId);
    if (recipient === null) return true;
    const { COMPANY_PRODUCT_NAME } = getCompanyConfig();
    return await makeDeliverer()(
      recipient,
      renderAccountBanned({
        productName: COMPANY_PRODUCT_NAME,
        supportEmail: links.supportEmail(),
        i18n: getI18nInstance(recipient.locale),
      }),
      { kind: "account_banned" },
    );
  } catch (error: unknown) {
    logQuietly("warn", "admin.ban_mail_failed", { userId, error: errorMessage(error) });
    return false;
  }
}
