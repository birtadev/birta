import path from "node:path";

import { sql } from "drizzle-orm";
import type { MigrationConfig } from "drizzle-orm/migrator";

import { versionMigrations } from "@/extensions/migrations";

import type { Db } from ".";

/**
 * When the core's first migration is dated. It holds the whole schema as the migrations
 * before it left it, and carries the date of the last of them: a database that has them all
 * skips it, an empty one is made by it.
 */
export const BASELINE_AT = 1797578820039;

/** The sets to apply, in order, from the folder the drizzle directories lie in. */
export function migrationSets(root: string): MigrationConfig[] {
  return [
    { migrationsFolder: path.join(root, "drizzle") },
    ...versionMigrations.map(({ folder, journal }) => ({
      migrationsFolder: path.join(root, folder),
      migrationsTable: journal,
    })),
  ];
}

/** Refuse a database left halfway through the older migrations: the first one would collide with it. */
export async function refuseOlderDatabase(db: Db): Promise<void> {
  const [journal] = rowsOf(await db.execute(sql`select to_regclass('drizzle.__drizzle_migrations') is not null as found`));
  if (journal?.found !== true) return;
  const [last] = rowsOf(await db.execute(sql`select max(created_at)::text as at from drizzle.__drizzle_migrations`));
  if (typeof last?.at !== "string" || Number(last.at) >= BASELINE_AT) return;
  throw new Error(
    "This database was last updated by a release older than the one this version can continue from. " +
      "Start the last release that still carries the older migrations once, let it migrate, then start this version again.",
  );
}

/** The rows of a raw query: one driver answers with the array itself, the other wraps it. */
function rowsOf(result: unknown): Record<string, unknown>[] {
  const rows: unknown =
    typeof result === "object" && result !== null && "rows" in result ? result.rows : result;
  if (!Array.isArray(rows)) return [];
  return rows.filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null);
}
