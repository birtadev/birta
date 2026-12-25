import { afterEach, expect, test } from "bun:test";

import { getMigrationDatabaseUrl } from "../lib/config";
import { makeEnvHelpers } from "./helpers/env";

const POOLED = "postgresql://u:p@db-123-pooler.eu.example.com/neondb";
const DIRECT = "postgresql://u:p@db-123.eu.example.com/neondb";

const { applyEnv, restoreEnv } = makeEnvHelpers(["DATABASE_URL", "DATABASE_URL_UNPOOLED"]);
let saved: Map<string, string | undefined> | undefined;
afterEach(() => {
  if (saved) restoreEnv(saved);
});

test("production shape: pooled DATABASE_URL, migrations take the unpooled one", () => {
  saved = applyEnv({ DATABASE_URL: POOLED, DATABASE_URL_UNPOOLED: DIRECT });
  expect(getMigrationDatabaseUrl()).toBe(DIRECT);
});

test("a direct DATABASE_URL (compose, branch environments) needs no second address", () => {
  saved = applyEnv({ DATABASE_URL: DIRECT, DATABASE_URL_UNPOOLED: undefined });
  expect(getMigrationDatabaseUrl()).toBe(DIRECT);
});

test("a pooled address stops the boot instead of leaking the advisory lock", () => {
  saved = applyEnv({ DATABASE_URL: POOLED, DATABASE_URL_UNPOOLED: undefined });
  expect(() => getMigrationDatabaseUrl()).toThrow(/DATABASE_URL_UNPOOLED/);
});

test("a pooled DATABASE_URL_UNPOOLED is refused too", () => {
  saved = applyEnv({ DATABASE_URL: DIRECT, DATABASE_URL_UNPOOLED: POOLED });
  expect(() => getMigrationDatabaseUrl()).toThrow(/without -pooler/);
});
