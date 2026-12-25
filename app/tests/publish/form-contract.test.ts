// The contract as the agent reads it. A chat connection has nothing else to
// read: no repository, no llms.txt, no second call it knows to make. So every fact an
// agent needs to embed the form has to be in this text, and a fact that stopped being
// stated is a form that silently stops delivering leads — not a wording change.

import { expect, test } from "bun:test";

import {
  fieldRuleText,
  fieldRule,
  INTAKE_REFUSAL_CODES,
  intakeRefusalStatus,
  renderForm,
  submitPath,
  windowText,
  type LeadForm,
  type LeadIntakeLimits,
} from "@/lib/publish";

const LIMITS: LeadIntakeLimits = {
  shortMaxLength: 500,
  longMaxLength: 5000,
  emailMaxLength: 254,
  phoneMinDigits: 4,
  phoneMaxDigits: 20,
  numberMin: -1000000000,
  numberMax: 1000000000,
  numberMaxDecimals: 4,
  datePastYears: 120,
  dateFutureYears: 10,
  bodyMaxBytes: 65536,
  maxPerVisitor: 5,
  visitorWindowSeconds: 600,
  maxPerProject: 200,
  projectWindowSeconds: 3600,
};

const FORM: LeadForm = {
  key: "order_cake",
  label: "Cake order",
  fields: [
    { key: "name", type: "short_text", required: true, label: "Name" },
    { key: "phone", type: "phone", required: false },
    { key: "needed_on", type: "date", required: false },
    {
      key: "filling",
      type: "single_choice",
      required: false,
      options: [{ value: "chocolate", label: "dark chocolate" }, { value: "vanilla" }],
    },
    { key: "agreed", type: "consent", required: true },
  ],
};

test("the contract says where a submission goes and what the answers are", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(submitPath("order_cake")).toBe("/_forms/order_cake");
  expect(rendered).toContain(`POST ${submitPath("order_cake")}`);
  expect(rendered).toContain("content-type application/json");
  expect(rendered).toContain("a JSON object of these field keys and nothing else");
  expect(rendered).toContain('201 {"status":"accepted"}');
  expect(rendered).toContain("at most 65536 bytes");
  // What an unfilled value looks like belongs to the contract: the markup decides
  // whether to send the key at all.
  expect(rendered).toContain('An absent key, null, "" and [] all mean not filled in');
});

test("every refusal code is documented under the status it answers with", () => {
  const rendered = renderForm(FORM, LIMITS);
  for (const code of INTAKE_REFUSAL_CODES) {
    expect(rendered).toContain(code);
    expect(rendered).toContain(`${intakeRefusalStatus(code)} (`);
  }
  // Grouped, smallest status first, so the list reads as a status table.
  expect(rendered).toContain("400 (");
  expect(rendered.indexOf("400 (")).toBeLessThan(rendered.indexOf("429 ("));
});

test("every field is stated once, numbered, with its own rule beneath it", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain('Form order_cake ("Cake order") — 5 fields');
  expect(rendered).toContain('1. name ("Name") — short text, required');
  expect(rendered).toContain("2. phone — phone, optional");
  // One numbered line per declared field, in the declared order, each carrying its own
  // rule underneath — and no second, machine-shaped copy of the same facts beside it.
  const numbered = rendered.split("\n").filter((line) => /^\d+\. /.test(line));
  expect(numbered.map((line) => line.split(" —")[0])).toEqual([
    '1. name ("Name")',
    "2. phone",
    "3. needed_on",
    "4. filling",
    "5. agreed",
  ]);
  expect(rendered).not.toContain("```");
  // The rule under a field is the rule the field itself reports, not a second wording.
  const nameField = FORM.fields[0];
  if (nameField === undefined) throw new Error("the fixture's first field is the name");
  expect(rendered).toContain(fieldRuleText(fieldRule(nameField, LIMITS)));
});

test("the contract names both frequency limits by their numbers", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("a visitor may send 5 submissions in 10 minutes");
  expect(rendered).toContain("too_many_submissions");
  expect(rendered).toContain("the site takes 200 leads in an hour");
  expect(rendered).toContain("project_busy");
});

test("the contract warns that a refused attempt spends the visitor's budget too", () => {
  // The fact an agent cannot guess: debugging a broken submission by resending it walks
  // into the limit, and the limit then reads as a second, unrelated breakage.
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("Every attempt spends the visitor's budget, refused ones included");
  expect(rendered).toContain("resending a broken submission until it works runs into the limit");
});

test("the contract says the page's own script sends the submission", () => {
  // A native form submit posts form-encoded fields, which intake cannot read: the form
  // looks wired up and delivers nothing at all.
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("The page's own script sends it");
  expect(rendered).toContain("native form submit posts form-encoded fields");
  expect(rendered).toContain("refused as invalid_body");
});

test("the contract says intake is public and needs nothing secret in the markup", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("Intake is public");
  expect(rendered).toContain("no key, token, project id or absolute address");
  // The path is relative on purpose: a connected domain and a renamed project must not
  // need the markup touched.
  expect(rendered).toContain("the standard address or a connected domain");
});

test("the contract says versions take leads too, and that no re-publish is needed", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("on version and draft addresses alike");
  expect(rendered).not.toContain("preview_not_accepted");
  expect(rendered).toContain("declaring or changing a form needs no re-publish");
});

test("the keys-are-the-contract rule is stated on every read, not only on a write", () => {
  const rendered = renderForm(FORM, LIMITS);
  expect(rendered).toContain("the form key and the field keys above are the contract");
  expect(rendered).toContain("matched exactly");
  expect(rendered).toContain("renaming a label on the page changes nothing here");
});

test("a server that reported no limits states no numbers at all", () => {
  const rendered = renderForm(FORM, null);
  // A ceiling nobody reported is left unstated rather than invented.
  expect(rendered).not.toContain("bytes");
  expect(rendered).not.toContain("Limits:");
  expect(rendered).not.toContain("too_many_submissions in");
  // Everything that does not depend on a number is still there.
  expect(rendered).toContain(`POST ${submitPath("order_cake")}`);
  expect(rendered).toContain("The page's own script sends it");
  expect(rendered).toContain("on version and draft addresses alike");
  expect(rendered).toContain("matched exactly");
});

test("a window reads the way a refusal says it back", () => {
  expect(windowText(600)).toBe("10 minutes");
  expect(windowText(60)).toBe("a minute");
  expect(windowText(3600)).toBe("an hour");
  expect(windowText(7200)).toBe("2 hours");
});

test("a limit of one is not pluralised", () => {
  const rendered = renderForm(FORM, { ...LIMITS, maxPerVisitor: 1, maxPerProject: 1 });
  expect(rendered).toContain("a visitor may send 1 submission in 10 minutes");
  expect(rendered).toContain("the site takes 1 lead in an hour");
});
