// Spin up an in-memory Postgres (pglite) with the real migrations applied, so
// repo tests exercise the actual Drizzle queries without a running database.

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";

import type { Db } from "../../lib/db";
import { migrationSets } from "../../lib/db/migrations";
import * as schema from "../../lib/db/schema";

export type TestDb = ReturnType<typeof drizzle<typeof schema>>;

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The migrated schema as a data directory image, built once per test process.
 *
 * Applying the migrations is what a fresh database costs: ~0.7s of the ~0.13s a
 * pglite instance otherwise needs. Every test in the file asks for its own database,
 * so paying that per test is most of the suite's runtime. Migrating once and handing
 * out copies of the result keeps each test's database its own while charging the
 * migrations to the process rather than to the test.
 */
let seedImage: Promise<Blob> | null = null;

function migratedImage(): Promise<Blob> {
  seedImage ??= (async () => {
    const client = new PGlite();
    for (const set of migrationSets(ROOT)) await migrate(drizzle(client, { schema }), set);
    // "none": the image never leaves memory, so compressing it only costs time.
    const image = await client.dumpDataDir("none");
    await client.close();
    return image;
  })();
  return seedImage;
}

/**
 * Fresh migrated pglite DB for one test, typed as the shared production `Db` so
 * it can be injected via setTestDb. Each call is fully isolated.
 */
export async function makeTestDb(): Promise<TestDb & Db> {
  const client = await PGlite.create({ loadDataDir: await migratedImage() });
  return drizzle(client, { schema });
}

/** Insert a user row the project tables can reference (FK to user.id). */
export async function seedUser(
  db: TestDb,
  id: string,
  email: string,
  locale?: string,
): Promise<void> {
  // locale is what the owner last signed in with; left null here unless a
  // test is about the language, which is the state of every pre-existing account.
  await db.insert(schema.user).values({ id, name: id, email, locale });
}

/**
 * Insert a live panel session for a user. The review cookie names the session it was
 * minted from and is only honoured while that row is alive, so anything
 * that opens a version address needs one.
 */
export async function seedSession(db: TestDb, id: string, userId: string): Promise<string> {
  const inAnHour = new Date(Date.now() + 3_600_000);
  await db.insert(schema.session).values({
    id,
    userId,
    token: `${id}-token`,
    expiresAt: inAnHour,
    updatedAt: new Date(),
  });
  return id;
}

/**
 * Close the underlying pglite instance. Each makeTestDb() opens a fresh one; a
 * leaked instance keeps the process from exiting cleanly, which surfaces as a
 * non-zero `bun test` exit code (99) even with every assertion passing.
 */
export async function closeTestDb(db: TestDb): Promise<void> {
  await db.$client.close();
}
