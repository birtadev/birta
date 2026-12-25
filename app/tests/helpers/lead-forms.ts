// The fixture the lead-form tests run against: one owner with a project, a
// second owner to prove a foreign project is nobody else's business, and the stubbed
// admin session the panel routes read.
//
// Shared by the declaration tests and the surface tests so both judge one server. The
// ceilings are deliberately tiny, because the limits are configuration and the tests
// prove the server honours whatever it is given rather than numbers written into the
// code.

import { mock } from "bun:test";

import type { LeadFormField } from "@/lib/publish";

import * as auth from "@/lib/auth";
import { setTestDb } from "@/lib/db";
import { createProject } from "@/lib/projects/repo";

// mock.module is global to the whole run and survives mock.restore(), so the real
// module has to be put back by hand or later files import the stub. Captured at import
// time, before any test has had a chance to replace it.
const realAuth = { ...auth };

import { makeEnvHelpers } from "./env";
import { memS3, newStore, restoreS3, type MemStore } from "./mem-s3";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./test-db";

export const OWNER = "u1";
export const OTHER = "u2";
export const SLUG = "cake-shop";

export const VALID_ENV: Record<string, string> = {
  SITE_BASE_DOMAIN: "pages.example",
  LEAD_FORM_MAX_PER_PROJECT: "2",
  LEAD_FORM_MAX_FIELDS: "3",
  LEAD_FORM_MAX_KEY_LENGTH: "10",
  LEAD_FORM_MAX_LABEL_LENGTH: "12",
  LEAD_FORM_MAX_OPTIONS: "2",
  // A form's answer documents the intake ceilings this server enforces,
  // so reading a form needs them too.
  LEAD_MAX_SHORT_VALUE_LENGTH: "20",
  LEAD_MAX_LONG_VALUE_LENGTH: "50",
  LEAD_MAX_EMAIL_LENGTH: "18",
  LEAD_PHONE_MIN_DIGITS: "4",
  LEAD_PHONE_MAX_DIGITS: "11",
  LEAD_NUMBER_MIN: "-100",
  LEAD_NUMBER_MAX: "1000",
  LEAD_NUMBER_MAX_DECIMALS: "2",
  LEAD_DATE_PAST_YEARS: "5",
  LEAD_DATE_FUTURE_YEARS: "1",
  LEAD_MAX_BYTES: "2048",
  LEAD_MAX_PER_VISITOR: "3",
  LEAD_VISITOR_WINDOW_SECONDS: "600",
  LEAD_MAX_PER_PROJECT: "4",
  LEAD_PROJECT_WINDOW_SECONDS: "3600",
  // Read by the project-delete route's storage cleanup.
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
};

const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(VALID_ENV));

/** Stub the admin session to a signed-in user id (or null). */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(userId ? { user: { id: userId, email: "u@x.com" } } : null),
      },
    }),
  }));
}

export const ctx = (slug: string): { params: Promise<{ slug: string }> } => ({
  params: Promise.resolve({ slug }),
});

export const bare = (): Request => new Request("http://localhost/api");

export const NAME: LeadFormField = { key: "name", type: "short_text", required: true };
export const PHONE: LeadFormField = { key: "phone", type: "phone", required: false };

/** The project under test, its database and what the fixture replaced. */
export interface FormsFixture {
  db: TestDb;
  store: MemStore;
  projectId: string;
  savedEnv: Map<string, string | undefined>;
}

/** Raise the fixture: two owners, one project, the session stubbed to its owner. */
export async function startFormsFixture(): Promise<FormsFixture> {
  const savedEnv = applyEnv(VALID_ENV);
  const db = await makeTestDb();
  setTestDb(db);
  const store = newStore();
  memS3(store);
  await seedUser(db, OWNER, "u1@example.com");
  await seedUser(db, OTHER, "u2@example.com");
  const project = await createProject(OWNER, { name: "Cake shop", slug: SLUG });
  mockSession(OWNER);
  return { db, store, projectId: project.id, savedEnv };
}

/** Take the fixture down, putting the real auth module back for later test files. */
export async function stopFormsFixture(fixture: FormsFixture): Promise<void> {
  mock.module("@/lib/auth", () => realAuth);
  restoreS3();
  setTestDb(undefined);
  await closeTestDb(fixture.db);
  restoreEnv(fixture.savedEnv);
}
