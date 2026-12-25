// Postgres SQLSTATE 23505 = unique_violation. Drizzle wraps driver errors in a
// DrizzleQueryError and puts the real error (with `.code`) on `.cause`, so we
// check the error and one level of cause — covers postgres-js and pglite alike.
const UNIQUE_VIOLATION = "23505";
// SQLSTATE 23503 = foreign_key_violation: the row it points at is not there. Read the
// same way, because an outside message can name an account that never existed here.
const FOREIGN_KEY_VIOLATION = "23503";

/** Read a string property off an unknown value, or undefined. */
function stringProp(e: unknown, key: string): string | undefined {
  if (typeof e !== "object" || e === null || !(key in e)) return undefined;
  const value: unknown = Reflect.get(e, key);
  return typeof value === "string" ? value : undefined;
}

/** The error itself and its one level of cause — the two places driver data hides. */
function withCause(e: unknown): unknown[] {
  const cause = typeof e === "object" && e !== null && "cause" in e ? e.cause : undefined;
  return [e, cause];
}

/** True when an error (or its cause) is a Postgres unique-constraint violation. */
export function isUniqueViolation(e: unknown): boolean {
  return withCause(e).some((it) => stringProp(it, "code") === UNIQUE_VIOLATION);
}

/** True when an error (or its cause) is a Postgres foreign-key violation. */
export function isForeignKeyViolation(e: unknown): boolean {
  return withCause(e).some((it) => stringProp(it, "code") === FOREIGN_KEY_VIOLATION);
}

/**
 * Which constraint a unique violation tripped, or null when it is not one (or
 * the driver did not say). Lets a caller tell two unique constraints on the same
 * table apart — a taken project address from a taken project name —
 * without a pre-check SELECT that a concurrent insert could still race.
 * postgres-js names the field `constraint_name`, node-postgres and pglite
 * `constraint`; both are read.
 */
export function uniqueViolationConstraint(e: unknown): string | null {
  if (!isUniqueViolation(e)) return null;
  for (const it of withCause(e)) {
    const name = stringProp(it, "constraint_name") ?? stringProp(it, "constraint");
    if (name !== undefined) return name;
  }
  return null;
}
