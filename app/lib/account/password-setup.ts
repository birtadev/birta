// The password a person sets themselves after an invite link on a stack without mail. It
// is the same issued password an admin generates — the same row, the same sign-in — only
// the hand that wrote it differs, and the record names that hand.

import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { passwordSetup, user } from "@/lib/db/schema";
import { writePassword } from "@/lib/admin/password";

import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password-limits";

/** The screen every panel page sends such a person to until the password is set. */
export const SET_PASSWORD_PATH = "/set-password";


/** Mark the account as owing a password. */
export async function requirePasswordSetup(userId: string): Promise<void> {
  await getDb().insert(passwordSetup).values({ userId }).onConflictDoNothing();
}

/** Whether the account still has to set its password before going anywhere. */
export async function needsPasswordSetup(userId: string): Promise<boolean> {
  const [row] = await getDb().select({ userId: passwordSetup.userId }).from(passwordSetup).where(eq(passwordSetup.userId, userId)).limit(1);
  return row !== undefined;
}

/** How setting ended. */
export type SetupOutcome = { kind: "set" } | { kind: "not_needed" } | { kind: "bad_password" };

/** Write the password — replacing the old one — and lift the mark, in one transaction. */
export async function completePasswordSetup(userId: string, password: string): Promise<SetupOutcome> {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) return { kind: "bad_password" };
  return await getDb().transaction(async (tx) => {
    const lifted = await tx.delete(passwordSetup).where(eq(passwordSetup.userId, userId)).returning({ userId: passwordSetup.userId });
    if (lifted.length === 0) return { kind: "not_needed" };
    const [person] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId)).limit(1);
    if (person === undefined) return { kind: "not_needed" };
    await writePassword(tx, userId, password, person.email);
    return { kind: "set" };
  });
}
