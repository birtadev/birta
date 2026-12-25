// Leads have no limit. However many a site receives in a month, every one
// reads in full — in the panel and in an agent's answer — and nothing is "closed".

import { afterEach, beforeEach, expect, test } from "bun:test";

import { renderLead, renderLeadList } from "@/lib/publish";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { declareForm } from "@/lib/leads/forms";
import { insertLead } from "@/lib/leads/lead-repo";
import { readLead, readLeads } from "@/lib/leads/received";
import { createProject, type Project } from "@/lib/projects/repo";

import { makeEnvHelpers } from "./helpers/env";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

const OWNER = "owner";
// Enough for a monthly cap to show, if there were one.
const MANY_LEADS = 12;

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://app.birta.test",
  LEAD_FORM_MAX_PER_PROJECT: "5",
  LEAD_FORM_MAX_FIELDS: "20",
  LEAD_FORM_MAX_KEY_LENGTH: "64",
  LEAD_FORM_MAX_LABEL_LENGTH: "120",
  LEAD_FORM_MAX_OPTIONS: "30",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;

/**
 * One lead as it would have arrived at a given moment: both its receipt time and the
 * position it was stamped with are the test's to choose, because a month that is not
 * the current one cannot be produced by inserting now. The stamping itself is
 * exercised through the intake core further down.
 */
async function lead(at: string, name: string, position: number): Promise<string> {
  const row = await insertLead(
    project.id,
    "order",
    [{ key: "name", type: "short_text", label: "Name", value: name }],
    "cake-shop.pages.example",
  );
  await db
    .update(schema.lead)
    .set({ createdAt: new Date(at), monthPosition: position })
    .where(eq(schema.lead.id, row.id));
  return row.id;
}

/** A dozen leads in July, oldest first. */
async function fillJuly(): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 1; i <= MANY_LEADS; i++) {
    const day = String(i).padStart(2, "0");
    ids.push(await lead(`2026-07-${day}T10:00:00.000Z`, `July ${i}`, i));
  }
  return ids;
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, OWNER, "owner@example.com");
  project = await createProject(OWNER, { name: "Cake shop", slug: "cake-shop" });
  await declareForm(project.id, "order", "Order", [
    { key: "name", type: "short_text", required: true, label: "Name" },
  ]);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

test("every lead of a busy month reads in full", async () => {
  const ids = await fillJuly();
  const page = await readLeads(project);
  expect(page.leads).toHaveLength(MANY_LEADS);
  for (const one of page.leads) expect(one.fields).toHaveLength(1);

  const last = await readLead(project, ids[MANY_LEADS - 1] ?? "");
  expect(last?.fields[0]?.value).toBe(`July ${MANY_LEADS}`);
});

// Both agent connections print from the same renderers, so an agent hears the content
// of every lead.
test("an agent's answer carries the content of the last lead of a busy month", async () => {
  const ids = await fillJuly();
  const shown = await readLead(project, ids[MANY_LEADS - 1] ?? "");
  if (!shown) throw new Error("the lead set up above is gone");

  const detail = renderLead(shown);
  expect(detail).toContain(`July ${MANY_LEADS}`);
  expect(detail).not.toContain("plan");

  const list = renderLeadList((await readLeads(project)).leads);
  expect(list).toContain(`July ${MANY_LEADS}`);
  expect(list).not.toContain("plan");
});
