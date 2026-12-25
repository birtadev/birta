// How an account is signed wherever its work is shown: the name it
// set, or its email when it set none. One rule, one place — a remark and a version
// in the same project must not sign the same person two different ways.

import { eq, inArray } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";

/**
 * The signature to show for an account. Resolved at read time everywhere, so renaming
 * an account re-signs everything it did rather than leaving stale copies behind.
 */
export function accountSignature(name: string | null, email: string): string {
  const trimmed = (name ?? "").trim();
  return trimmed === "" ? email : trimmed;
}

/** One account's signature, or null when the account is gone. */
export async function signatureFor(userId: string): Promise<string | null> {
  const [row] = await getDb()
    .select({ name: user.name, email: user.email })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row ? accountSignature(row.name, row.email) : null;
}

/**
 * Author signatures for a list of versions, keyed by version row id — one query for
 * the whole history rather than one per row. Versions with no author (everything
 * published before sharing existed, and anything whose author's account is gone)
 * are simply absent: the caller shows nothing rather than guessing.
 */
export async function versionAuthors(
  versions: Array<{ id: string; authorId: string | null }>,
): Promise<Map<string, string>> {
  const authorIds = [...new Set(versions.flatMap((v) => (v.authorId === null ? [] : [v.authorId])))];
  if (authorIds.length === 0) return new Map();

  const rows = await getDb()
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(inArray(user.id, authorIds));
  const byAccount = new Map(rows.map((r) => [r.id, accountSignature(r.name, r.email)]));

  const byVersion = new Map<string, string>();
  for (const v of versions) {
    const signature = v.authorId === null ? undefined : byAccount.get(v.authorId);
    if (signature !== undefined) byVersion.set(v.id, signature);
  }
  return byVersion;
}
