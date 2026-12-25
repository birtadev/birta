import type { MigrationSet } from "@/lib/extension-points/migrations";

/** The core's own migrations (drizzle/) make everything an instance needs. */
export const versionMigrations: readonly MigrationSet[] = [];
