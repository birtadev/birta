// The streak of wrong passwords one address is allowed before the step stops taking
// them, and the pause that follows. Kept as its own test
// because the numbers are the product's promise: as many tries as the one-time code
// allows, and the same pause the code measures before it may be asked for again.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { createPasswordAttempts } from "@/lib/auth-password-attempts";
import { setTestDb } from "@/lib/db";

import { closeTestDb, makeTestDb, type TestDb } from "./helpers/test-db";

const COOLDOWN = 60;
const MAX = 5;
const OWNER = "owner@example.com";

// Time is moved by hand rather than waited out: a test that really waits a minute is a
// test nobody runs.
const realNow = Date.now;
let now = 1_700_000_000_000;
let db: TestDb;
beforeEach(async () => {
  now = 1_700_000_000_000;
  Date.now = () => now;
  db = await makeTestDb();
  setTestDb(db);
});
afterEach(async () => {
  Date.now = realNow;
  setTestDb(undefined);
  await closeTestDb(db);
});

test("an address with no wrong tries behind it waits for nothing", async () => {
  const attempts = createPasswordAttempts();
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(0);
});

test("the step keeps taking tries until the allowance is spent, then holds the pause", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 1; spent < MAX; spent += 1) {
    await attempts.record(OWNER, COOLDOWN);
    expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(0);
  }
  await attempts.record(OWNER, COOLDOWN);
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(COOLDOWN);
});

test("the pause runs down and lets the address back in", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX; spent += 1) await attempts.record(OWNER, COOLDOWN);

  now += 30_000;
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(30);

  now += 30_000;
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(0);
});

test("asking how long to wait does not lengthen the wait", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX; spent += 1) await attempts.record(OWNER, COOLDOWN);

  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(COOLDOWN);
  now += 10_000;
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(50);
});

test("what is counted is wrong tries IN A ROW — one that works wipes the streak", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX - 1; spent += 1) await attempts.record(OWNER, COOLDOWN);
  await attempts.clear(OWNER);

  for (let spent = 0; spent < MAX - 1; spent += 1) await attempts.record(OWNER, COOLDOWN);
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(0);
});

test("a streak that goes quiet for longer than the pause starts over", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX - 1; spent += 1) await attempts.record(OWNER, COOLDOWN);

  now += COOLDOWN * 1000 + 1;
  for (let spent = 0; spent < MAX - 1; spent += 1) await attempts.record(OWNER, COOLDOWN);
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(0);
});

test("the count follows the address, not the spelling of it", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX; spent += 1) await attempts.record(OWNER.toUpperCase(), COOLDOWN);
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(COOLDOWN);
});

test("one address running out says nothing about another", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX; spent += 1) await attempts.record(OWNER, COOLDOWN);
  expect(await attempts.retryAfterSeconds("someone@example.com", COOLDOWN, MAX)).toBe(0);
});

test("a wait shorter than a second is still a wait, not a lie by rounding", async () => {
  const attempts = createPasswordAttempts();
  for (let spent = 0; spent < MAX; spent += 1) await attempts.record(OWNER, COOLDOWN);

  now += COOLDOWN * 1000 - 1;
  expect(await attempts.retryAfterSeconds(OWNER, COOLDOWN, MAX)).toBe(1);
});
