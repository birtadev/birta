import { afterEach, beforeEach, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { insertLead } from "@/lib/leads/lead-repo";

import { makeEnvHelpers } from "./helpers/env";
import {
  FIELDS,
  OWNER,
  post,
  startIntakeFixture,
  stopIntakeFixture,
  type IntakeFixture,
} from "./helpers/lead-intake";
import { startEventRecorder, type EventRecorder } from "./helpers/event-recorder";

// The first lead is the moment a site starts paying off, and it is the one event a
// visitor triggers — so this file is as much about what does NOT travel with it
// (no submitted values, no addresses) as about the fact itself.
const { applyEnv, restoreEnv } = makeEnvHelpers(["LOG_LEVEL"]);

const VISITOR = { name: "Maria", phone: "+7 999 123 45 67" };

let fixture: IntakeFixture;
let logEnv: Map<string, string | undefined>;
let recorder: EventRecorder;

beforeEach(async () => {
  fixture = await startIntakeFixture();
  logEnv = applyEnv({ LOG_LEVEL: "error" });
  recorder = startEventRecorder();
});

afterEach(async () => {
  recorder.stop();
  restoreEnv(logEnv);
  await stopIntakeFixture(fixture);
  setTestDb(undefined);
});

test("an accepted submission is reported against the owner, and the first one says so", async () => {
  expect((await post(VISITOR)).status).toBe(201);

  // Whether it is the first lead is read off the database, so the report lands just
  // after the 201 the visitor already has.
  await recorder.drain(1);
  expect(recorder.names()).toEqual(["lead_received"]);
  const event = recorder.only("lead_received");
  expect(event.properties).toMatchObject({ first_lead: true, surface: "site" });
  // The visitor has no account; the lead belongs to the owner's chain.
  expect(event.distinct_id).toContain(OWNER);

  recorder.events.length = 0;
  expect((await post({ name: "Peter" }, { from: "203.0.113.2" })).status).toBe(201);
  await recorder.drain(1);
  expect(recorder.only("lead_received").properties.first_lead).toBe(false);
});

test("exactly one lead is the project's first, whatever the order they land in", async () => {
  // Two submissions from different visitors, taken together. Asking "is anything
  // ahead of me" rather than "how many are there" is what keeps this at exactly one.
  const [first, second] = await Promise.all([
    post(VISITOR, { from: "203.0.113.3" }),
    post({ name: "Peter" }, { from: "203.0.113.4" }),
  ]);

  expect([first.status, second.status]).toEqual([201, 201]);
  await recorder.drain(2);
  const flags = recorder.events
    .filter((e) => e.event === "lead_received")
    .map((e) => e.properties.first_lead);
  expect(flags).toHaveLength(2);
  expect(flags.filter((flag) => flag === true)).toHaveLength(1);
});

test("nothing the visitor typed travels with the event", async () => {
  expect((await post(VISITOR)).status).toBe(201);
  await recorder.drain(1);

  const serialized = JSON.stringify(recorder.only("lead_received"));
  expect(serialized).not.toContain(VISITOR.name);
  expect(serialized).not.toContain("999");
  expect(serialized).not.toContain("order_cake");
});

test("a refused submission is not a lead", async () => {
  // A required field left out — the form is declared with "name" required.
  expect((await post({ phone: "+7 999 123 45 67" })).status).toBe(400);
  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});

test("declaring and deleting a form is reported as the agent's", async () => {
  const { createFormTool, deleteFormTool } = await import("@/lib/mcp/form-tools");

  expect((await createFormTool(OWNER, "cake-shop", "from_agent", undefined, FIELDS)).isError).toBe(false);
  expect(recorder.names()).toEqual(["form_created"]);
  expect(recorder.only("form_created").properties.surface).toBe("agent");

  recorder.events.length = 0;
  expect((await deleteFormTool(OWNER, "cake-shop", "from_agent")).isError).toBe(false);
  await recorder.drain(1);
  expect(recorder.only("form_deleted").properties).toMatchObject({
    had_leads: false,
    surface: "agent",
  });
});

test("deleting a form says whether anything ever came through it", async () => {
  await insertLead(fixture.projectId, "order_cake", [], "cake-shop.pages.example");
  const { deleteFormTool } = await import("@/lib/mcp/form-tools");

  expect((await deleteFormTool(OWNER, "cake-shop", "order_cake")).isError).toBe(false);

  await recorder.drain(1);
  expect(recorder.only("form_deleted").properties).toMatchObject({
    had_leads: true,
    surface: "agent",
  });
});

test("deleting a form the project never declared reports nothing", async () => {
  const { deleteFormTool } = await import("@/lib/mcp/form-tools");

  expect((await deleteFormTool(OWNER, "cake-shop", "no_such_form")).isError).toBe(true);
  await recorder.quiet();
  expect(recorder.names()).toEqual([]);
});
