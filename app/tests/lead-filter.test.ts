// The two rules the Leads tab is built on that need no
// database: which forms its filter offers, and when a render is only a prefetch.
//
// Both used to live inside the page they serve, where nothing could reach them. They
// are here because each has a case that is invisible on a happy path — a form that was
// deleted while its leads stayed, and a link the owner merely hovered.

import { expect, test } from "bun:test";

import { filterForms, isPrefetch } from "@/lib/leads/received";

/** The declared forms as the repository hands them over: key to title, or no title. */
const declared = (entries: Array<[string, string | null]>): Map<string, string | null> =>
  new Map(entries);

test("the filter offers every declared form first, titled as it stands now", () => {
  const forms = filterForms(
    declared([
      ["order_cake", "Cake order"],
      ["callback", null],
    ]),
    ["order_cake"],
    null,
  );
  expect(forms).toEqual([
    { key: "order_cake", label: "Cake order", deleted: false },
    // Declared but never titled: it is still a declared form, and the panel falls back
    // to its key on its own.
    { key: "callback", label: null, deleted: false },
  ]);
});

test("a form that is gone stays offered as long as its leads are here", () => {
  // Its leads did not go anywhere, so the owner has to be able to narrow to them —
  // marked as deleted, because there is no title to show and no form to change.
  const forms = filterForms(declared([["order_cake", "Order"]]), ["order_cake", "summer_sale"], null);
  expect(forms).toEqual([
    { key: "order_cake", label: "Order", deleted: false },
    { key: "summer_sale", label: null, deleted: true },
  ]);
});

test("gone forms are listed in a stable order, whatever order they were counted in", () => {
  const counted = ["winter", "autumn", "spring"];
  const forms = filterForms(declared([]), counted, null);
  expect(forms.map((form) => form.key)).toEqual(["autumn", "spring", "winter"]);
});

test("a selection nothing knows about is offered too, so the control is never blank", () => {
  // A stale link: the key names neither a declared form nor one with leads. Dropping it
  // would leave the filter showing "every form" while the list showed one form's leads.
  const forms = filterForms(declared([["order_cake", null]]), ["order_cake"], "long_gone");
  expect(forms).toEqual([
    { key: "order_cake", label: null, deleted: false },
    { key: "long_gone", label: null, deleted: true },
  ]);
});

test("a selection that is already offered is not offered twice", () => {
  const declaredOnce = filterForms(declared([["order_cake", null]]), [], "order_cake");
  expect(declaredOnce.map((form) => form.key)).toEqual(["order_cake"]);

  const goneOnce = filterForms(declared([]), ["summer_sale"], "summer_sale");
  expect(goneOnce).toEqual([{ key: "summer_sale", label: null, deleted: true }]);
});

test("a project with no forms and no leads offers nothing to narrow by", () => {
  expect(filterForms(declared([]), [], null)).toEqual([]);
});

test("a prefetch is recognised by either signal Next sends, and by nothing else", () => {
  const headersWith = (entries: Record<string, string>): Headers => new Headers(entries);

  expect(isPrefetch(headersWith({ "next-router-prefetch": "1" }))).toBe(true);
  expect(isPrefetch(headersWith({ purpose: "prefetch" }))).toBe(true);
  // The owner actually arriving: neither header, or a value that is not the signal.
  expect(isPrefetch(headersWith({}))).toBe(false);
  expect(isPrefetch(headersWith({ "next-router-prefetch": "0" }))).toBe(false);
  expect(isPrefetch(headersWith({ purpose: "preview" }))).toBe(false);
  // A plain fetch of the same page is an arrival, not a prefetch.
  expect(isPrefetch(headersWith({ accept: "text/html", "user-agent": "Mozilla/5.0" }))).toBe(false);
});
