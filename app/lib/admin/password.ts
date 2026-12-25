// The issued password: generated here, shown to the admin once, and
// kept only as Better Auth's own hash on the credential account row — the same row
// `make set-password` writes. Who issued it and when live beside it in issued_password.

import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

import { getDb, type Db } from "@/lib/db";
import { account, issuedPassword, user } from "@/lib/db/schema";

// Better Auth files a password under this provider and looks for it there on sign-in.
const CREDENTIAL_PROVIDER = "credential";

/** Length of a generated password. */
export const PASSWORD_LENGTH = 16;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
// The largest multiple of the alphabet below 256: bytes above it are redrawn, so every
// symbol is equally likely.
const FAIR_LIMIT = 256 - (256 % ALPHABET.length);

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A fresh password of latin letters and digits, uniformly drawn. */
export function generatePassword(): string {
  let out = "";
  while (out.length < PASSWORD_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(PASSWORD_LENGTH * 2))) {
      if (byte >= FAIR_LIMIT) continue;
      out += ALPHABET[byte % ALPHABET.length];
      if (out.length === PASSWORD_LENGTH) break;
    }
  }
  return out;
}

/** How issuing ended. */
export type IssueOutcome =
  | { kind: "issued"; password: string }
  // A password is there that this tab did not know about: ask before replacing.
  | { kind: "confirm_replace" }
  | { kind: "gone" };

/** Whether the account has a password to sign in with, issued here or before the feature. */
export async function hasPassword(db: Db | Tx, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL_PROVIDER)))
    .limit(1);
  return row !== undefined;
}

/** Write the hash of a password onto the account and note who issued it, in one transaction. */
export async function writePassword(tx: Tx, userId: string, password: string, adminEmail: string): Promise<void> {
  const hash = await hashPassword(password);
  const now = new Date();
  // No unique key over (user_id, provider_id): update what is there, insert otherwise.
  const updated = await tx
    .update(account)
    .set({ password: hash, updatedAt: now })
    .where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL_PROVIDER)))
    .returning({ id: account.id });
  if (updated.length === 0) {
    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: CREDENTIAL_PROVIDER,
      userId,
      password: hash,
      updatedAt: now,
    });
  }
  await tx
    .insert(issuedPassword)
    .values({ userId, issuedAt: now, issuedByEmail: adminEmail })
    .onConflictDoUpdate({ target: issuedPassword.userId, set: { issuedAt: now, issuedByEmail: adminEmail } });
}

/**
 * Issue a new password. `replace` says the admin confirmed replacing one; a tab that
 * saw no password gets confirm_replace when another admin issued one meanwhile.
 */
export async function issuePassword(userId: string, adminEmail: string, replace: boolean): Promise<IssueOutcome> {
  return getDb().transaction(async (tx) => {
    const [person] = await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    if (person === undefined) return { kind: "gone" };
    if (!replace && (await hasPassword(tx, userId))) return { kind: "confirm_replace" };
    const password = generatePassword();
    await writePassword(tx, userId, password, adminEmail);
    return { kind: "issued", password };
  });
}

/** Withdraw the password; withdrawing none is not an error. Open sessions stay. */
export async function removePassword(userId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx.delete(account).where(and(eq(account.userId, userId), eq(account.providerId, CREDENTIAL_PROVIDER)));
    await tx.delete(issuedPassword).where(eq(issuedPassword.userId, userId));
  });
}
