// The validation rules as the agent reads them. These assertions are the
// contract: an agent writes the site's markup from this text, so a rule that stopped
// being stated, or started being stated wrongly, is a broken promise — not a wording
// change. What surrounds the rules — where a submission goes, how often, what comes
// back — is covered in form-contract.test.ts.

import { expect, test } from "bun:test";

import {
  DATE_FORMAT,
  fieldRule,
  fieldRuleText,
  type LeadForm,
  type LeadFormField,
  type LeadValueLimits,
} from "@/lib/publish";

const LIMITS: LeadValueLimits = {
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

/** The rule of one field of a form under test. */
function ruleOf(field: LeadFormField) {
  return fieldRule(field, LIMITS);
}

test("a text rule carries the ceiling of its own type, not another type's", () => {
  const short = ruleOf({ key: "a", type: "short_text", required: true });
  const long = ruleOf({ key: "b", type: "long_text", required: false });
  const mail = ruleOf({ key: "c", type: "email", required: false });
  expect(short.json).toBe("string");
  expect(short.maxLength).toBe(500);
  expect(long.maxLength).toBe(5000);
  // An address has its own, tighter ceiling: past it, it cannot be delivered to.
  expect(mail.maxLength).toBe(254);
  // A required field can also be refused for being absent; an optional one cannot.
  expect(short.refusals).toContain("missing_field");
  expect(long.refusals).not.toContain("missing_field");
});

test("every type is bounded, and the rule says by what", () => {
  // The two choice types are bounded by their own declaration, so they carry one.
  const choices = [{ value: "a" }, { value: "b" }];
  const fields: LeadFormField[] = [
    { key: "a", type: "short_text", required: false },
    { key: "b", type: "long_text", required: false },
    { key: "c", type: "email", required: false },
    { key: "d", type: "phone", required: false },
    { key: "e", type: "number", required: false },
    { key: "f", type: "date", required: false },
    { key: "g", type: "single_choice", required: false, options: choices },
    { key: "h", type: "multi_choice", required: false, options: choices },
    { key: "i", type: "consent", required: false },
  ];
  const bounded = new Map(fields.map((field) => [field.type, fieldRuleText(ruleOf(field))]));
  expect(bounded.get("short_text")).toContain("at most 500 characters");
  expect(bounded.get("long_text")).toContain("at most 5000 characters");
  expect(bounded.get("email")).toContain("at most 254 characters");
  expect(bounded.get("phone")).toContain("carrying 4–20 digits");
  expect(bounded.get("number")).toContain("between -1000000000 and 1000000000");
  expect(bounded.get("number")).toContain("at most 4 decimal places");
  expect(bounded.get("date")).toContain("120 years before and 10 years after");
  expect(bounded.get("single_choice")).toContain("one of: a, b");
  expect(bounded.get("multi_choice")).toContain("at most 2 values");
  expect(bounded.get("consent")).toContain("JSON boolean");
});

test("a rule states no ceiling at all when the server reported none", () => {
  const rule = fieldRule({ key: "a", type: "short_text", required: true }, null);
  expect(rule.maxLength).toBeUndefined();
  expect(fieldRuleText(rule)).toBe(
    "JSON string. Refused as missing_field, invalid_value, value_too_long.",
  );
});

test("every field type says which JSON it takes", () => {
  const json = (type: LeadFormField["type"]): string =>
    ruleOf({ key: "x", type, required: false }).json;
  expect(json("short_text")).toBe("string");
  expect(json("email")).toBe("string");
  expect(json("phone")).toBe("string");
  expect(json("date")).toBe("string");
  expect(json("single_choice")).toBe("string");
  expect(json("number")).toBe("number");
  expect(json("consent")).toBe("boolean");
  expect(json("multi_choice")).toBe("array of strings");
});

test("a phone rule carries the pattern and the digit range it is actually held to", () => {
  const rule = ruleOf({ key: "phone", type: "phone", required: false });
  expect(rule.minDigits).toBe(LIMITS.phoneMinDigits);
  expect(rule.maxDigits).toBe(LIMITS.phoneMaxDigits);
  expect(rule.pattern).toBe("^\\+?[\\d\\s\\-().]+$");
  expect(fieldRuleText(rule)).toContain("carrying 4–20 digits");
});

test("a number rule carries its range and its precision", () => {
  const rule = ruleOf({ key: "count", type: "number", required: false });
  expect(rule.min).toBe(LIMITS.numberMin);
  expect(rule.max).toBe(LIMITS.numberMax);
  expect(rule.maxDecimals).toBe(LIMITS.numberMaxDecimals);
  expect(rule.refusals).toEqual(["invalid_value", "value_out_of_range", "value_too_precise"]);

  // A whole-number field says so rather than quoting a zero.
  const whole = fieldRule({ key: "count", type: "number", required: false }, {
    ...LIMITS,
    numberMaxDecimals: 0,
  });
  expect(fieldRuleText(whole)).toContain("whole — no decimals");
});

test("a date rule carries the window it accepts, measured from the day of submission", () => {
  const rule = ruleOf({ key: "born", type: "date", required: false });
  expect(rule.pastYears).toBe(LIMITS.datePastYears);
  expect(rule.futureYears).toBe(LIMITS.dateFutureYears);
  expect(fieldRuleText(rule)).toContain(
    "falling between 120 years before and 10 years after the day it is submitted",
  );
  expect(rule.refusals).toContain("value_out_of_range");
});

test("a date rule names its format and warns that the day has to exist", () => {
  const rule = ruleOf({ key: "needed_on", type: "date", required: false });
  expect(rule.format).toBe(DATE_FORMAT);
  expect(fieldRuleText(rule)).toContain(`formatted ${DATE_FORMAT}`);
  expect(fieldRuleText(rule)).toContain("The day has to exist — 2026-02-31 does not.");
});

test("a choice rule lists the values a submission is matched by, with their labels", () => {
  const field = FORM.fields[3];
  if (field === undefined) throw new Error("the choice field is the fixture's fourth");
  const rule = ruleOf(field);
  expect(rule.oneOf).toEqual(["chocolate", "vanilla"]);
  // The label travels so update_form can send it back; the value stays the contract.
  expect(rule.optionLabels).toEqual({ chocolate: "dark chocolate" });
  expect(fieldRuleText(rule)).toContain('one of: chocolate ("dark chocolate"), vanilla');
  expect(rule.refusals).toContain("not_an_option");
});

test("a required consent says it counts only as given, and how it is refused", () => {
  const required = ruleOf({ key: "agreed", type: "consent", required: true });
  expect(required.mustBeTrue).toBe(true);
  expect(required.refusals).toEqual(["missing_field", "invalid_value", "consent_not_given"]);
  expect(fieldRuleText(required)).toContain("counts only as given");

  // An optional consent is a fact either way, so "not given" is not a refusal.
  const optional = ruleOf({ key: "news", type: "consent", required: false });
  expect(optional.mustBeTrue).toBeUndefined();
  expect(optional.refusals).toEqual(["invalid_value"]);
});

test("a number rule admits the digits-as-string a form submits", () => {
  const rule = ruleOf({ key: "count", type: "number", required: false });
  expect(rule.json).toBe("number");
  expect(fieldRuleText(rule)).toContain("string of digits is accepted");
});

