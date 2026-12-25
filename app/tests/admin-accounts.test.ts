// Accounts an admin makes and the passwords an admin issues — the
// generated password, the stale-tab guard before replacing one, withdrawing it, and an
// account created with its password in one go or not at all.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

import { createAccount } from "@/lib/admin/create-account";
import { generatePassword, issuePassword, PASSWORD_LENGTH, removePassword } from "@/lib/admin/password";
import { setTestDb } from "@/lib/db";
import { account, issuedPassword, user } from "@/lib/db/schema";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const ADMIN = "admin@instance.example";
const NOW = new Date("2026-10-27T15:00:00Z");

let db: TestDb;

beforeEach(async () => {
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "u1", "u1@example.com");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
});

/** The stored hash of the user's password, or null when there is none. */
async function storedHash(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  return row?.password ?? null;
}

test("a generated password is 16 latin letters and digits, different every time", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const password = generatePassword();
    expect(password).toHaveLength(PASSWORD_LENGTH);
    expect(password).toMatch(/^[A-Za-z0-9]+$/);
    seen.add(password);
  }
  expect(seen.size).toBe(50);
});

test("an issued password signs in and records who issued it, the hash only", async () => {
  const out = await issuePassword("u1", ADMIN, false);
  if (out.kind !== "issued") throw new Error(`not issued: ${out.kind}`);
  const hash = await storedHash("u1");
  if (hash === null) throw new Error("no credential written");
  expect(hash).not.toContain(out.password);
  expect(await verifyPassword({ hash, password: out.password })).toBe(true);
  const [issued] = await db.select().from(issuedPassword).where(eq(issuedPassword.userId, "u1"));
  expect(issued?.issuedByEmail).toBe(ADMIN);
});

test("a tab that saw no password is asked to confirm before one is replaced", async () => {
  const first = await issuePassword("u1", ADMIN, false);
  if (first.kind !== "issued") throw new Error("not issued");
  expect(await issuePassword("u1", "other@instance.example", false)).toEqual({ kind: "confirm_replace" });
  // Unconfirmed: the first password still works.
  const kept = await storedHash("u1");
  expect(kept !== null && (await verifyPassword({ hash: kept, password: first.password }))).toBe(true);

  const second = await issuePassword("u1", "other@instance.example", true);
  if (second.kind !== "issued") throw new Error("not replaced");
  const hash = await storedHash("u1");
  if (hash === null) throw new Error("credential lost");
  expect(await verifyPassword({ hash, password: first.password })).toBe(false);
  expect(await verifyPassword({ hash, password: second.password })).toBe(true);
  // One credential row, updated in place.
  const rows = await db.select().from(account).where(eq(account.userId, "u1"));
  expect(rows).toHaveLength(1);
  const [issued] = await db.select().from(issuedPassword).where(eq(issuedPassword.userId, "u1"));
  expect(issued?.issuedByEmail).toBe("other@instance.example");
});

test("a password set before the feature also needs confirming", async () => {
  await db.insert(account).values({
    id: "a1",
    accountId: "u1",
    providerId: "credential",
    userId: "u1",
    password: "old-hash",
    updatedAt: NOW,
  });
  expect(await issuePassword("u1", ADMIN, false)).toEqual({ kind: "confirm_replace" });
});

test("withdrawing a password removes it and its note; withdrawing none is fine", async () => {
  await issuePassword("u1", ADMIN, false);
  await removePassword("u1");
  expect(await storedHash("u1")).toBeNull();
  expect(await db.select().from(issuedPassword)).toEqual([]);
  await removePassword("u1");
  expect(await issuePassword("nobody", ADMIN, false)).toEqual({ kind: "gone" });
});

test("a created account is lower-cased, verified, and carries its password", async () => {
  const out = await createAccount({ email: "  New.Person@Example.COM ", generatePassword: true }, ADMIN, NOW);
  if (out.kind !== "created") throw new Error(`not created: ${out.kind}`);
  const [row] = await db.select().from(user).where(eq(user.id, out.userId));
  expect(row?.email).toBe("new.person@example.com");
  expect(row?.emailVerified).toBe(true);
  expect(row?.isAdmin).toBe(false);
  expect(row?.name).toBe("new.person");
  if (out.password === null) throw new Error("no password generated");
  const hash = await storedHash(out.userId);
  expect(hash !== null && (await verifyPassword({ hash, password: out.password }))).toBe(true);
});

test("an account created without a password has none", async () => {
  const out = await createAccount({ email: "plain@example.com", generatePassword: false }, ADMIN, NOW);
  if (out.kind !== "created") throw new Error("not created");
  expect(out.password).toBeNull();
  expect(await storedHash(out.userId)).toBeNull();
});

test("an email already taken, in any case, names the existing account", async () => {
  await seedUser(db, "legacy", "Mixed@Example.com");
  expect(await createAccount({ email: "u1@EXAMPLE.com", generatePassword: true }, ADMIN, NOW)).toEqual({
    kind: "exists",
    userId: "u1",
  });
  expect(await createAccount({ email: "mixed@example.com", generatePassword: false }, ADMIN, NOW)).toEqual({
    kind: "exists",
    userId: "legacy",
  });
});

test("a bad email creates nothing at all", async () => {
  const before = await db.select().from(user);
  expect(await createAccount({ email: "not-an-email", generatePassword: true }, ADMIN, NOW)).toEqual({
    kind: "bad_email",
  });
  expect(await db.select().from(user)).toHaveLength(before.length);
  expect(await db.select().from(account)).toEqual([]);
});
