// The shared lead vocabulary: how a received lead reads back to a model.

import { expect, test } from "bun:test";

import {
  formatLeadValue,
  isLeadValue,
  leadPreview,
  optionText,
  renderLead,
  renderLeadList,
  type Lead,
  type LeadEntry,
} from "@/lib/publish";

const NAME: LeadEntry = { key: "name", type: "short_text", label: "Name", value: "Anna" };
const PHONE: LeadEntry = { key: "phone", type: "phone", value: "+7 900 123-45-67" };
const NOTE: LeadEntry = { key: "note", type: "long_text", value: "A cake for Saturday" };
const FILLING: LeadEntry = {
  key: "filling",
  type: "single_choice",
  label: "Filling",
  value: "chocolate",
  optionLabels: { chocolate: "Chocolate" },
};
const CONSENT: LeadEntry = { key: "agreed", type: "consent", value: true };

const LEAD: Lead = {
  id: "11111111-2222-3333-4444-555555555555",
  form: "order_cake",
  formLabel: "Cake order",
  formDeleted: false,
  at: "2026-07-04T10:05:00.000Z",
  read: false,
  host: "cake-shop.pages.example",
  fields: [NAME, PHONE, NOTE, FILLING, CONSENT],
};

test("a value reads as the visitor left it, with a choice shown by its own words", () => {
  expect(formatLeadValue(NAME)).toBe("Anna");
  expect(formatLeadValue(CONSENT)).toBe("yes");
  expect(formatLeadValue({ ...CONSENT, value: false })).toBe("no");
  expect(formatLeadValue(FILLING)).toBe("Chocolate");
  // An option that carried no label falls back to the value a submission sent.
  expect(formatLeadValue({ ...FILLING, optionLabels: {} })).toBe("chocolate");
  expect(
    formatLeadValue({
      key: "extras",
      type: "multi_choice",
      value: ["candles", "box"],
      optionLabels: { box: "Gift box" },
    }),
  ).toBe("candles, Gift box");
  expect(optionText(FILLING, "vanilla")).toBe("vanilla");
});

test("a preview line carries the short values only, and at most two of them", () => {
  // The long text and the consent say nothing at a glance, so they stay out.
  expect(leadPreview(LEAD.fields)).toBe("Anna · +7 900 123-45-67");
  expect(leadPreview([NOTE, CONSENT])).toBe("");
  expect(leadPreview([])).toBe("");
});

test("the list names every lead by its id, its form and whether it is still new", () => {
  const text = renderLeadList([LEAD]);
  expect(text).toContain(LEAD.id);
  expect(text).toContain('order_cake ("Cake order")');
  expect(text).toContain("new");
  expect(text).toContain("get_lead");
  // A seen lead is not called new.
  expect(renderLeadList([{ ...LEAD, read: true }])).not.toContain("· new");
  // A deleted form is still named, and said to be gone.
  expect(renderLeadList([{ ...LEAD, formDeleted: true }])).toContain("form deleted");
});

test("a truncated list says so instead of presenting a page as the whole story", () => {
  const text = renderLeadList([LEAD], { truncated: true });
  expect(text).toContain("The 1 newest leads");
  expect(text).toContain("there are more");
  expect(renderLeadList([LEAD])).not.toContain("there are more");
});

test("an empty list says why it is empty, differently when only the new ones were asked for", () => {
  expect(renderLeadList([])).toContain("No leads for this project yet");
  expect(renderLeadList([], { unreadOnly: true })).toBe("No new leads for this project.");
});

test("one lead prints every field it arrived with, and says it is a snapshot", () => {
  const text = renderLead(LEAD);
  expect(text).toContain('name ("Name") — Anna');
  expect(text).toContain("phone — +7 900 123-45-67");
  expect(text).toContain('filling ("Filling") — Chocolate');
  expect(text).toContain("agreed — yes");
  expect(text).toContain("cake-shop.pages.example");
  expect(text).toContain("not seen by the owner yet");
  expect(text).toContain("do not alter it");
});

test("a stored value is a string, a number, a boolean or a list of strings", () => {
  for (const value of ["x", 1, true, [], ["a"]]) expect(isLeadValue(value)).toBe(true);
  for (const value of [null, undefined, {}, [1], [null]]) expect(isLeadValue(value)).toBe(false);
});
