/** Migrations of tables only one version has, applied after the core's own. */
export interface MigrationSet {
  /** The folder of generated SQL, next to drizzle/. */
  folder: string;
  /** The journal table of this set, apart from the core's, so neither skips the other's. */
  journal: string;
}
