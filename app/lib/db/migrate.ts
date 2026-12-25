import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { getMigrationDatabaseUrl } from "../config";
import { logger } from "../logger";

import { backfillSourcesBucket } from "./backfill";
import { migrationSets, refuseOlderDatabase } from "./migrations";
import * as schema from "./schema";

// Arbitrary lock key: every booting machine grabs the same advisory lock before
// migrating, so a rolling deploy that starts several machines at once applies
// pending migrations once, serially, instead of racing each other. Kept a plain
// number (cast to bigint in SQL) to avoid a BigInt literal — the tsconfig target
// is below ES2020, so `n` literals don't type-check during next build.
const MIGRATION_LOCK_KEY = 4_021_775_001;

/**
 * Apply pending migrations using only drizzle-orm + postgres (no drizzle-kit in
 * the runtime image). The generated SQL is copied next to this script there, so it is
 * resolved relative to the running file, not the cwd. Run from the container entrypoint before the server starts.
 */
async function main(): Promise<void> {
  // max: 1 — a migration owns a single connection; the advisory lock is
  // session-scoped, so it must ride the same connection across the migrate call.
  // onnotice is silenced: drizzle re-issues CREATE ... IF NOT EXISTS for its own
  // bookkeeping table on every run, which would log a NOTICE on each boot.
  // Always a direct connection: a pooler can't run all DDL or hold the session-level
  // lock (see getMigrationDatabaseUrl).
  const sql = postgres(getMigrationDatabaseUrl(), {
    max: 1,
    onnotice: () => {},
  });
  try {
    await sql`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY}::bigint)`;
    try {
      const db = drizzle(sql, { schema });
      await refuseOlderDatabase(db);
      for (const set of migrationSets(import.meta.dir)) await migrate(db, set);
      logger.info("db.migrate_complete");
      // One-shot storage move, on this same locked connection so a
      // rolling deploy runs it once. A failure must not abort the boot: the site
      // keeps serving, and the next start retries because the marker row is only
      // written after a full pass.
      try {
        await backfillSourcesBucket(db);
      } catch (error: unknown) {
        logger.error("db.sources_backfill_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      await sql`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`;
    }
  } finally {
    await sql.end();
  }
}

try {
  await main();
} catch (error: unknown) {
  // A failed migration must abort the boot (non-zero exit) so a broken schema
  // never starts serving traffic.
  logger.error("db.migrate_failed", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
