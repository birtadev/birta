import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { getConfig } from "@/lib/config";

import * as schema from "./schema";

// The shared Drizzle surface across drivers: production uses postgres-js, tests
// inject a pglite instance (both extend PgDatabase), so this is the common type.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let instance: Db | undefined;
let testDb: Db | undefined;

/**
 * Test seam: force getDb() to return this instance (e.g. an in-memory pglite db)
 * until cleared with undefined. Avoids module-mock timing/leak issues in tests.
 */
export function setTestDb(db: Db | undefined): void {
  testDb = db;
}

/** Memoized db client so importing this module needs no env (next build runs env-less). */
export function getDb(): Db {
  if (testDb) return testDb;
  instance ??= drizzle(postgres(getConfig().DATABASE_URL), { schema });
  return instance;
}
