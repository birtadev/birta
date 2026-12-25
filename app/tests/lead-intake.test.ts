// The accepting half: what a published site may submit, on
// which addresses, and what a stored lead keeps. Every way a submission can be
// refused lives next door in lead-refusals.test.ts, against the same fixture.
//
// Two invariants are asserted repeatedly because everything downstream rests on
// them: a lead is matched by the form's key, and what it stores is a snapshot that
// no later change to the form can rewrite.

import { afterEach, beforeEach, expect, test } from "bun:test";

import type { LeadFormField } from "@/lib/publish";

import { connectDomain, markDomainActive } from "@/lib/domains/repo";
import { declareForm, changeForm, removeForm } from "@/lib/leads/forms";
import { resetLeadRateLimit } from "@/lib/leads/rate-limit";

import { POST as customPost } from "../app/api/custom/[...path]/route";


import {
  HOST,
  OWNER,
  SLUG,
  codeOf,
  post,
  startIntakeFixture,
  stopIntakeFixture,
  storedLeads,
  type IntakeFixture,
} from "./helpers/lead-intake";

let fixture: IntakeFixture;
let projectId: string;

beforeEach(async () => {
  fixture = await startIntakeFixture();
  projectId = fixture.projectId;
});

afterEach(async () => {
  await stopIntakeFixture(fixture);
});

// --- accepting -------------------------------------------------------------------

test("a submission matching the declared form is stored as the lead it arrived as", async () => {
  const res = await post({ name: "Anna", phone: "+7 900 123-45-67", filling: "chocolate" });
  expect(res.status).toBe(201);

  const [lead] = await storedLeads(projectId);
  expect(lead?.formKey).toBe("order_cake");
  expect(lead?.siteHost).toBe(HOST);
  expect(lead?.readAt).toBeNull(); // arrives new
  // Declaration order, not submission order, and the labels of this moment.
  expect(lead?.fields.map((f) => f.key)).toEqual(["name", "phone", "filling"]);
  expect(lead?.fields[0]?.label).toBe("Name");
  expect(lead?.fields[0]?.value).toBe("Anna");
  // The picked option keeps the words the visitor chose from, by value.
  expect(lead?.fields[2]?.value).toBe("chocolate");
  expect(lead?.fields[2]?.optionLabels).toEqual({ chocolate: "dark chocolate" });
});

test("an optional field left blank simply does not reach the lead", async () => {
  await post({ name: "Anna", phone: "", filling: null });
  const [lead] = await storedLeads(projectId);
  expect(lead?.fields.map((f) => f.key)).toEqual(["name"]);
});

test("every declared field type accepts the value its markup submits", async () => {
  const every: LeadFormField[] = [
    { key: "a", type: "short_text", required: true },
    { key: "b", type: "long_text", required: true },
    { key: "c", type: "email", required: true },
    { key: "d", type: "phone", required: true },
    { key: "e", type: "number", required: true },
    { key: "f", type: "date", required: true },
    { key: "g", type: "single_choice", required: true, options: [{ value: "x" }, { value: "y" }] },
    { key: "h", type: "multi_choice", required: true, options: [{ value: "x" }, { value: "y" }] },
    { key: "i", type: "consent", required: true },
  ];
  const declared = await declareForm(projectId, "every", undefined, every);
  expect(declared.kind).toBe("declared");

  const res = await post(
    {
      a: "short",
      b: "a longer message",
      c: "anna@example.com",
      d: "+7 900 123-45-67",
      e: "42",
      f: "2026-07-04",
      g: "x",
      h: ["y", "x"],
      i: true,
    },
    { path: ["_forms", "every"] },
  );
  expect(res.status).toBe(201);

  const lead = (await storedLeads(projectId)).find((row) => row.formKey === "every");
  const values = new Map(lead?.fields.map((f) => [f.key, f.value]));
  expect(values.get("e")).toBe(42); // digits arrive as a number
  expect(values.get("f")).toBe("2026-07-04");
  // The order follows the declaration, not the submission, so two leads with the same
  // picks read alike.
  expect(values.get("h")).toEqual(["x", "y"]);
  expect(values.get("i")).toBe(true);
});

test("intake works on a connected domain, with the same core and the host it arrived on", async () => {
  const connected = await connectDomain(OWNER, SLUG, "cakes.example.com");
  expect(connected.ok).toBe(true);
  expect(await markDomainActive(projectId)).toBe("active");

  const path = ["_forms", "order_cake"];
  const res = await customPost(
    new Request(`http://cakes.example.com/${path.join("/")}`, {
      method: "POST",
      headers: {
        host: "cakes.example.com",
        "content-type": "application/json",
        "user-agent": "Mozilla/5.0 (visitor)",
      },
      body: JSON.stringify({ name: "Peter" }),
    }),
    { params: Promise.resolve({ path }) },
  );
  expect(res.status).toBe(201);
  const [lead] = await storedLeads(projectId);
  expect(lead?.siteHost).toBe("cakes.example.com");
});

test("a field named after an inherited property is read as the visitor's own, or not at all", async () => {
  // "constructor" is a valid key by the contract rule, and reading it through the
  // prototype chain would hand back Object's function as if it had been submitted —
  // refusing every submission that leaves this optional field blank.
  const declared = await declareForm(projectId, "quirky", undefined, [
    { key: "name", type: "short_text", required: true },
    { key: "constructor", type: "short_text", required: false },
  ]);
  expect(declared.kind).toBe("declared");

  const path = ["_forms", "quirky"];
  expect((await post({ name: "Anna" }, { path })).status).toBe(201);
  const blank = (await storedLeads(projectId)).find((row) => row.formKey === "quirky");
  expect(blank?.fields.map((f) => f.key)).toEqual(["name"]);

  await resetLeadRateLimit();
  expect((await post({ name: "Peter", constructor: "mine" }, { path, from: "203.0.113.5" })).status).toBe(201);
  const filled = (await storedLeads(projectId)).find(
    (row) => row.formKey === "quirky" && row.fields.length === 2,
  );
  expect(filled?.fields[1]?.value).toBe("mine");
});

// --- the snapshot ----------------------------------------------------------------

test("changing the form afterwards leaves a received lead exactly as it arrived", async () => {
  await post({ name: "Anna", filling: "chocolate" });

  const changed = await changeForm(projectId, "order_cake", "Cakes to order", [
    { key: "name", type: "short_text", required: true, label: "What is your name" },
    { key: "filling", type: "single_choice", required: true, options: [{ value: "vanilla" }] },
  ]);
  expect(changed.kind).toBe("changed");

  const [lead] = await storedLeads(projectId);
  // The field label, the option label and the value it arrived with — all frozen,
  // even though the field is now labelled differently and "chocolate" is gone.
  expect(lead?.fields[0]?.label).toBe("Name");
  expect(lead?.fields[1]?.value).toBe("chocolate");
  expect(lead?.fields[1]?.optionLabels).toEqual({ chocolate: "dark chocolate" });
  // And it still names the form by the key it came through.
  expect(lead?.formKey).toBe("order_cake");
});

test("deleting the form keeps its leads and stops intake under that key", async () => {
  await post({ name: "Anna" });
  expect(await removeForm(projectId, "order_cake")).toEqual({ kind: "deleted" });

  expect(await storedLeads(projectId)).toHaveLength(1);
  await resetLeadRateLimit();
  expect(await codeOf(await post({ name: "Peter" }))).toBe("no_such_form");
});
