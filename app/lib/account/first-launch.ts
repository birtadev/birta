// The first account of an instance. Nobody can invite the first administrator,
// so while the instance has no account at all its address offers to make one.

import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";

import { accounts } from "@/extensions/accounts";
import { looksLikeEmail } from "@/lib/admin/email-shape";
import { writePassword } from "@/lib/admin/password";
import { getDb, type Db } from "@/lib/db";
import { user } from "@/lib/db/schema";

import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./password-limits";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Whether the instance waits for its first administrator; never where people sign up themselves. */
export async function awaitsFirstAdmin(db: Db | Tx = getDb()): Promise<boolean> {
  if (accounts.selfSignUp) return false;
  const [anyone] = await db.select({ id: user.id }).from(user).limit(1);
  return anyone === undefined;
}

/** How creating the first administrator ended. */
export type FirstAdminOutcome = "created" | "closed" | "bad_email" | "bad_password";

/** Create the instance's first administrator, unless an account is there already. */
export async function createFirstAdmin(rawEmail: string, password: string): Promise<FirstAdminOutcome> {
  // Asked again under the lock; here it spares a closed instance the cost of a password hash.
  if (!(await awaitsFirstAdmin())) return "closed";
  const email = rawEmail.trim().toLowerCase();
  if (!looksLikeEmail(email)) return "bad_email";
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) return "bad_password";
  return getDb().transaction(async (tx) => {
    // Two people on a fresh instance at once: the second waits here and finds it closed.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('first-admin'))`);
    if (!(await awaitsFirstAdmin(tx))) return "closed";
    const id = randomUUID();
    await tx
      .insert(user)
      .values({ id, email, name: email.split("@")[0] ?? email, emailVerified: true, isAdmin: true });
    await writePassword(tx, id, password, email);
    return "created";
  });
}
