// An account an admin makes. Written straight into the user table,
// past Better Auth's hooks: an admin-made account is not a registration, so neither the
// sign-up event nor the mailing-list entry happens — but invitations to projects waiting
// for this address become roles right away, as at a registration. The email counts as
// verified, so a later Google or GitHub sign-in on it links to this account instead of
// being refused.

import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { redeemInvites } from "@/lib/projects/invites";

import { looksLikeEmail } from "./email-shape";
import { writePassword, generatePassword } from "./password";

/** What the admin filled in. */
export interface NewAccount {
  email: string;
  generatePassword: boolean;
}

/** How creating ended. */
export type CreateOutcome =
  | { kind: "created"; userId: string; password: string | null }
  | { kind: "exists"; userId: string }
  | { kind: "bad_email" };

/** Create the account with its password in one transaction, or name the existing one. */
export async function createAccount(input: NewAccount, adminEmail: string, now: Date = new Date()): Promise<CreateOutcome> {
  const outcome = await insertAccount(input, adminEmail, now);
  if (outcome.kind === "created") {
    // As in the registration hook (lib/auth.ts): a failure costs the invitation, not the account.
    const email = input.email.trim().toLowerCase();
    await redeemInvites(email, outcome.userId).catch((error: unknown) => {
      logger.error("admin.redeem_invites.failed", {
        userId: outcome.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
  return outcome;
}

async function insertAccount(input: NewAccount, adminEmail: string, now: Date): Promise<CreateOutcome> {
  if (!looksLikeEmail(input.email)) return { kind: "bad_email" };
  // Emails are compared as sign-in compares them: lower-cased.
  const email = input.email.trim().toLowerCase();
  const id = randomUUID();
  return await getDb().transaction(async (tx) => {
      // An older account may carry its email in another case; the unique key would miss it.
      const [same] = await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(sql`lower(${user.email})`, email))
        .limit(1);
      if (same !== undefined) return { kind: "exists", userId: same.id };
      const inserted = await tx
        .insert(user)
        .values({ id, email, name: email.split("@")[0] ?? email, emailVerified: true, createdAt: now })
        .onConflictDoNothing({ target: user.email })
        .returning({ id: user.id });
      if (inserted.length === 0) {
        const [existing] = await tx
          .select({ id: user.id })
          .from(user)
          .where(eq(sql`lower(${user.email})`, email))
          .limit(1);
        // The conflict is on this very email, so the row is there to name.
        if (existing === undefined) throw new Error("account vanished between insert and read");
        return { kind: "exists", userId: existing.id };
      }
      const password = input.generatePassword ? generatePassword() : null;
      if (password !== null) await writePassword(tx, id, password, adminEmail);
      return { kind: "created", userId: id, password };
    });
}
