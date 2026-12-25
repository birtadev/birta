// The online MCP tools: they reach the core asserted in
// lead-forms.test.ts and must accept and refuse declarations with the shared wording —
// so these tests assert on that wording, not on paraphrases.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { noSuchFormMessage, type LeadFormField } from "@/lib/publish";

import { readForms } from "@/lib/leads/forms";

import {
  createFormTool,
  deleteFormTool,
  getFormTool,
  listFormsTool,
  updateFormTool,
} from "../lib/mcp/form-tools";

import {
  NAME,
  OTHER,
  OWNER,
  PHONE,
  SLUG,
  startFormsFixture,
  stopFormsFixture,
  type FormsFixture,
} from "./helpers/lead-forms";

let fixture: FormsFixture;
let projectId: string;

beforeEach(async () => {
  fixture = await startFormsFixture();
  projectId = fixture.projectId;
});

afterEach(async () => {
  await stopFormsFixture(fixture);
});

test("the online tools declare, read, change and delete through the same core", async () => {
  const created = await createFormTool(OWNER, SLUG, "order", "Order", [NAME, PHONE]);
  expect(created.isError).toBe(false);
  expect(created.text).toContain('Form order ("Order") — 2 fields');
  expect(created.text).toContain("name — short text, required");

  const listed = await listFormsTool(OWNER, SLUG);
  expect(listed.text).toContain('order ("Order") — 2 fields');

  const one = await getFormTool(OWNER, SLUG, "order");
  expect(one.text).toContain("2. phone — phone");

  const changed = await updateFormTool(OWNER, SLUG, "order", undefined, [NAME]);
  expect(changed.isError).toBe(false);
  expect((await readForms(projectId))[0]?.fields).toEqual([NAME]);

  const removed = await deleteFormTool(OWNER, SLUG, "order");
  expect(removed.isError).toBe(false);
  expect(await readForms(projectId)).toHaveLength(0);
});

test("a form's answer documents the rule each value is held to, and this server's ceilings", async () => {
  // The instance's field ceiling is deliberately tiny; the contract needs a field per
  // type to document, so it is raised for this test alone.
  process.env.LEAD_FORM_MAX_FIELDS = "10";
  const fields: LeadFormField[] = [
    NAME,
    PHONE,
    { key: "count", type: "number", required: false },
    { key: "born", type: "date", required: false },
    { key: "filling", type: "single_choice", required: false, options: [{ value: "nuts", label: "Nuts" }] },
  ];
  const created = await createFormTool(OWNER, SLUG, "order", undefined, fields);
  const one = await getFormTool(OWNER, SLUG, "order");

  // A write answers with the same contract a read does, so the markup can be written
  // straight from the confirmation.
  for (const text of [created.text, one.text]) {
    // Every bound is this server's configuration, not a number baked into the docs.
    expect(text).toContain("at most 20 characters");
    expect(text).toContain("at most 2048 bytes");
    expect(text).toContain("carrying 4–11 digits");
    expect(text).toContain("between -100 and 1000");
    expect(text).toContain("at most 2 decimal places");
    expect(text).toContain("5 years before and 1 year after");
    expect(text).toContain('one of: nuts ("Nuts")');
    expect(text).toContain("Refused as missing_field, invalid_value, value_too_long.");
    // Where it goes, and the codes an answer can carry.
    expect(text).toContain("POST /_forms/order");
    expect(text).toContain('201 {"status":"accepted"}');
    expect(text).toContain("404 (no_such_form)");
    expect(text).toContain("413 (payload_too_large)");
  }

  // Raising a ceiling changes the documentation with no code change.
  process.env.LEAD_MAX_SHORT_VALUE_LENGTH = "77";
  expect((await getFormTool(OWNER, SLUG, "order")).text).toContain("at most 77 characters");

  // The list stays a summary: the full contract is one call away, not in every answer.
  const listed = await listFormsTool(OWNER, SLUG);
  expect(listed.text).not.toContain("POST /_forms/order");
  expect(listed.text).toContain("get_form");
});

test("an empty project tells the agent how to start", async () => {
  const listed = await listFormsTool(OWNER, SLUG);
  expect(listed.isError).toBe(false);
  expect(listed.text).toContain("create_form");
});

test("the online tools refuse a foreign project and an undeclared form", async () => {
  await createFormTool(OWNER, SLUG, "order", undefined, [NAME]);

  const foreign = await listFormsTool(OTHER, SLUG);
  expect(foreign.isError).toBe(true);

  const missing = await getFormTool(OWNER, SLUG, "ghost");
  expect(missing.isError).toBe(true);
  expect(missing.text).toBe(noSuchFormMessage("ghost"));
});

test("a key the project already declared is refused", async () => {
  await createFormTool(OWNER, SLUG, "order", undefined, [NAME]);

  const again = await createFormTool(OWNER, SLUG, "order", undefined, [NAME]);
  expect(again.isError).toBe(true);
  expect(await readForms(projectId)).toHaveLength(1);
});
