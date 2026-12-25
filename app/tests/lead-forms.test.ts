// The declaration rules and their limits, and the store that
// keeps them. The two agent connections that reach this core — the HTTP surface and
// the online MCP tools — are asserted next door in lead-forms-surface.test.ts.
//
// A declared form is a contract for intake: keys are matched byte for byte, and
// labels are display text that must never reach the matching. Both halves of that
// split are asserted here — a key that is not ASCII is refused, and a label that
// changes leaves the contract alone.

import { afterEach, beforeEach, expect, test } from "bun:test";

import { formRejectionMessage } from "@/lib/publish";

import { listForms } from "@/lib/leads/repo";
import { createProject } from "@/lib/projects/repo";

import { DELETE as deleteProjectRoute } from "../app/api/projects/[slug]/route";

import {
  NAME,
  OTHER,
  PHONE,
  SLUG,
  bare,
  ctx,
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

// --- declaration rules ---------------------------------------------------------

test("every declared field type is accepted, in the order it was sent", async () => {
  const { checkDeclaration } = await import("../lib/leads/fields");
  process.env.LEAD_FORM_MAX_FIELDS = "20";
  const sent = [
    { key: "a", type: "short_text" },
    { key: "b", type: "long_text" },
    { key: "c", type: "email" },
    { key: "d", type: "phone" },
    { key: "e", type: "number" },
    { key: "f", type: "date" },
    { key: "g", type: "single_choice", options: [{ value: "x" }, { value: "y" }] },
    { key: "h", type: "multi_choice", options: [{ value: "x" }] },
    { key: "i", type: "consent", required: true },
  ];

  const checked = checkDeclaration("order", undefined, sent);
  expect(checked.ok).toBe(true);
  if (!checked.ok) return;
  expect(checked.fields.map((f) => f.type)).toEqual([
    "short_text",
    "long_text",
    "email",
    "phone",
    "number",
    "date",
    "single_choice",
    "multi_choice",
    "consent",
  ]);
  // An omitted `required` is not required; the flag is always present in storage.
  expect(checked.fields[0]?.required).toBe(false);
  expect(checked.fields[8]?.required).toBe(true);
});

test("each way a declaration can be wrong has its own reason", async () => {
  const { checkDeclaration } = await import("../lib/leads/fields");
  const refusalOf = (key: unknown, fields: unknown): string | null => {
    const checked = checkDeclaration(key, undefined, fields);
    return checked.ok ? null : checked.refusal.code;
  };
  const choice = (options: unknown): unknown => [{ key: "a", type: "single_choice", options }];

  expect(refusalOf("", [NAME])).toBe("form_key_invalid");
  expect(refusalOf("x".repeat(11), [NAME])).toBe("form_key_invalid");
  expect(refusalOf("order", [])).toBe("no_fields");
  expect(refusalOf("order", "nope")).toBe("no_fields");
  expect(refusalOf("order", [NAME, PHONE, NAME, PHONE])).toBe("too_many_fields");
  expect(refusalOf("order", [NAME, { key: "name", type: "email" }])).toBe("duplicate_field");
  expect(refusalOf("order", [{ key: "", type: "email" }])).toBe("field_key_invalid");
  expect(refusalOf("order", [{ key: "x".repeat(11), type: "email" }])).toBe("field_key_invalid");
  expect(refusalOf("order", [{ key: "a", type: "colour" }])).toBe("unknown_type");
  expect(refusalOf("order", choice(undefined))).toBe("no_options");
  expect(refusalOf("order", choice([]))).toBe("no_options");
  expect(refusalOf("order", choice([{ value: "x" }, { value: "y" }, { value: "z" }]))).toBe(
    "too_many_options",
  );
  expect(refusalOf("order", choice([{ value: "Nuts" }]))).toBe("option_invalid");
  expect(refusalOf("order", choice([{ value: "x" }, { value: "x" }]))).toBe("duplicate_option");
  expect(refusalOf("order", [{ key: "a", type: "email", options: [{ value: "x" }] }])).toBe(
    "options_not_allowed",
  );
});

test("a key is ASCII and case-exact, so no two keys can look alike", async () => {
  const { checkDeclaration } = await import("../lib/leads/fields");
  const accepts = (key: string): boolean => checkDeclaration(key, undefined, [NAME]).ok;

  expect(accepts("order_cake")).toBe(true);
  expect(accepts("order2")).toBe(true);
  // Every one of these was accepted while the key doubled as the owner's label,
  // and each produced a pair no one could tell apart in the panel or in a log.
  expect(accepts("Order")).toBe(false);
  expect(accepts("order cake")).toBe(false);
  expect(accepts("commandé")).toBe(false);
  expect(accepts("order​cake")).toBe(false);
  expect(accepts("‮order")).toBe(false);
  expect(accepts("order\ncake")).toBe(false);
  expect(accepts("🎂")).toBe(false);
  expect(accepts("2order")).toBe(false);
  expect(accepts("order-cake")).toBe(false);
});

test("a label is display text: normalised, stripped of the invisible, never matched", async () => {
  const { checkDeclaration } = await import("../lib/leads/fields");
  const checked = checkDeclaration("order", "  Cake​   order\n ", [
    { key: "filling", type: "single_choice", options: [{ value: "nuts", label: " Nuts " }] },
    { key: "note", type: "long_text", options: [] },
  ]);
  expect(checked.ok).toBe(true);
  if (!checked.ok) return;
  // The key is untouched, the label loses the zero-width space and the line break.
  expect(checked.key).toBe("order");
  expect(checked.label).toBe("Cake order");
  expect(checked.fields[0]).toEqual({
    key: "filling",
    type: "single_choice",
    required: false,
    options: [{ value: "nuts", label: "Nuts" }],
  });
  // A label made only of invisible characters is no label, not an empty one.
  const blank = checkDeclaration("order", "​", [NAME]);
  expect(blank.ok && blank.label).toBeUndefined();
  // Counted in code points: 12 emoji are 12 characters, not 24.
  expect(checkDeclaration("order", "🎂".repeat(12), [NAME]).ok).toBe(true);
  const long = checkDeclaration("order", "x".repeat(13), [NAME]);
  expect(long.ok).toBe(false);
  if (!long.ok) expect(long.refusal.code).toBe("label_too_long");
});

// --- the store -----------------------------------------------------------------

test("a form key is unique within a project and free in another", async () => {
  const { declareForm } = await import("../lib/leads/forms");
  const other = await createProject(OTHER, { name: "Bakery", slug: "bakery" });

  expect((await declareForm(projectId, "order", undefined, [NAME])).kind).toBe("declared");
  const again = await declareForm(projectId, "order", "Another", [NAME]);
  expect(again.kind).toBe("rejected");
  if (again.kind === "rejected") {
    expect(again.refusal.code).toBe("form_key_taken");
    expect(formRejectionMessage(again.refusal)).toContain('"order"');
  }
  // Another project's keys are its own.
  expect((await declareForm(other.id, "order", undefined, [NAME])).kind).toBe("declared");
});

test("two forms may share a label — only the key is the contract", async () => {
  const { declareForm } = await import("../lib/leads/forms");
  expect((await declareForm(projectId, "call", "Request", [PHONE])).kind).toBe("declared");
  expect((await declareForm(projectId, "order", "Request", [PHONE])).kind).toBe("declared");
});

test("the per-project ceiling blocks the next declaration, not the fields it carries", async () => {
  const { declareForm } = await import("../lib/leads/forms");
  await declareForm(projectId, "one", undefined, [NAME]);
  await declareForm(projectId, "two", undefined, [NAME]);

  const third = await declareForm(projectId, "three", undefined, [NAME]);
  expect(third.kind).toBe("rejected");
  if (third.kind === "rejected") {
    expect(third.refusal.code).toBe("too_many_forms");
    expect(formRejectionMessage(third.refusal)).toContain("2 forms");
  }
});

test("a change replaces the whole composition and keeps the form's own key", async () => {
  const { changeForm, declareForm } = await import("../lib/leads/forms");
  await declareForm(projectId, "order", "Order", [NAME, PHONE]);

  const changed = await changeForm(projectId, "order", undefined, [PHONE]);
  expect(changed.kind).toBe("changed");
  if (changed.kind === "changed") {
    expect(changed.form.key).toBe("order");
    // An absent label leaves the stored title alone: changing fields must not
    // quietly drop the words the owner reads in the panel.
    expect(changed.form.label).toBe("Order");
    expect(changed.form.fields).toEqual([PHONE]);
  }
});

test("a retitle changes nothing the site has to submit", async () => {
  const { changeForm, declareForm } = await import("../lib/leads/forms");
  await declareForm(projectId, "order", "Order", [NAME, PHONE]);

  const changed = await changeForm(projectId, "order", "New", [NAME, PHONE]);
  expect(changed.kind).toBe("changed");
  if (changed.kind === "changed") {
    expect(changed.form.label).toBe("New");
    expect(changed.form.key).toBe("order");
    expect(changed.form.fields).toEqual([NAME, PHONE]);
  }
});

test("a change is refused whole — a bad field leaves the stored composition alone", async () => {
  const { changeForm, declareForm } = await import("../lib/leads/forms");
  await declareForm(projectId, "order", undefined, [NAME, PHONE]);

  const refused = await changeForm(projectId, "order", undefined, [
    { key: "pick", type: "single_choice" },
  ]);
  expect(refused.kind).toBe("rejected");
  const [stored] = await listForms(projectId);
  expect(stored?.fields).toHaveLength(2);
});

test("changing or deleting a form nobody declared says so", async () => {
  const { changeForm, removeForm } = await import("../lib/leads/forms");
  expect((await changeForm(projectId, "ghost", undefined, [NAME])).kind).toBe("no-such-form");
  expect((await removeForm(projectId, "ghost")).kind).toBe("no-such-form");
});

test("deleting a project takes its forms with it, despite the soft delete", async () => {
  const { declareForm } = await import("../lib/leads/forms");
  await declareForm(projectId, "order", undefined, [NAME]);

  const res = await deleteProjectRoute(bare(), ctx(SLUG));
  expect(res.status).toBe(200);
  expect(await listForms(projectId)).toHaveLength(0);
});
