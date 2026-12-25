// What the owner's own screens do with a lead: how one
// submitted value is shown, and the two-step delete that stands between a click and a
// message nobody can get back.
//
// The Lingui macro is compile-time only — Next transforms it, `bun test` does not — so
// it is replaced here by the runtime stand-in in helpers/lingui-macro.tsx. The
// assertions are therefore about which branch renders and what it renders, not about
// translation: the catalogs have their own checks.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";

import type { LeadEntry } from "@/lib/publish";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/");

const pushed: string[] = [];
let refreshed = 0;

// mock.module is global to the whole run, so the rest of next/navigation is kept as it
// is (a later file importing notFound must still get the real one) and put back after.
const realNavigation = { ...navigation };

mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({
    push: (href: string) => {
      pushed.push(href);
    },
    refresh: () => {
      refreshed += 1;
    },
  }),
}));

afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  // Last: anything restored above has to land on the real global, not on
  // happy-dom's copy of it.
  releaseDom();
});

const { renderToStaticMarkup } = await import("react-dom/server");
const { act, cleanup, fireEvent, render, waitFor } = await import("@testing-library/react");
const { LeadValue } = await import("@/app/app/projects/[slug]/leads/[id]/lead-value");
const { DeleteLeadButton } = await import(
  "@/app/app/projects/[slug]/leads/[id]/delete-lead-button"
);

const realFetch = globalThis.fetch;

beforeEach(() => {
  pushed.length = 0;
  refreshed = 0;
});

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

/** One value as the owner reads it, without the markup around it. */
function shown(entry: LeadEntry): string {
  return renderToStaticMarkup(<LeadValue entry={entry} />).replace(/<[^>]+>/g, "");
}

/** Click one control and let React finish with what the click started. */
async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    fireEvent.click(element);
  });
}

// --- one submitted value ----------------------------------------------------------

test("a consent reads as a word, not as a raw true or false", () => {
  expect(shown({ key: "agreed", type: "consent", value: true })).toBe("yes");
  expect(shown({ key: "agreed", type: "consent", value: false })).toBe("no");
});

test("a choice shows the words the visitor picked from, and falls back to the value", () => {
  const picked: LeadEntry = {
    key: "extras",
    type: "multi_choice",
    value: ["candles", "box"],
    optionLabels: { candles: "Candles", box: "Gift box" },
  };
  expect(shown(picked)).toBe("Candles, Gift box");
  // An option the form carried no label for: the contract value is all there is.
  expect(shown({ ...picked, optionLabels: { box: "Gift box" } })).toBe("candles, Gift box");
  expect(shown({ key: "filling", type: "single_choice", value: "nuts" })).toBe("nuts");
  expect(
    shown({
      key: "filling",
      type: "single_choice",
      value: "nuts",
      optionLabels: { nuts: "Nuts" },
    }),
  ).toBe("Nuts");
});

test("a date reads as the day the visitor picked, wherever the panel is read", () => {
  // A calendar date carries no time and no zone: parsed at UTC midnight, the day shown
  // is the day submitted rather than the one before it west of Greenwich.
  expect(shown({ key: "born", type: "date", value: "2026-07-04" })).toBe("Jul 4, 2026");
});

test("a number reads as it arrived, and a long text keeps its line breaks", () => {
  expect(shown({ key: "count", type: "number", value: 0 })).toBe("0");
  expect(shown({ key: "count", type: "number", value: 12.5 })).toBe("12.5");
  expect(shown({ key: "count", type: "number", value: -100 })).toBe("-100");

  const message: LeadEntry = { key: "note", type: "long_text", value: "First line\nSecond line" };
  expect(shown(message)).toBe("First line\nSecond line");
  // The line breaks only survive because the value is rendered as pre-wrapped text.
  expect(renderToStaticMarkup(<LeadValue entry={message} />)).toContain("whitespace-pre-line");
});

test("plain text is shown as the visitor typed it", () => {
  expect(shown({ key: "name", type: "short_text", value: "Anna" })).toBe("Anna");
  expect(shown({ key: "mail", type: "email", value: "anna@example.com" })).toBe(
    "anna@example.com",
  );
});

// --- deleting one lead ------------------------------------------------------------

test("deleting asks first, and cancelling leaves the lead alone", async () => {
  const calls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url));
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;

  const { getByText } = render(<DeleteLeadButton slug="cake-shop" leadId="lead-1" />);
  const question = "Delete this lead for good? You cannot get it back.";
  // Both states stay mounted so the confirmation grows in place, so "armed" is the
  // inert flag rather than the presence of the question.
  const armed = (): boolean => getByText(question).closest("[inert]") === null;

  expect(armed()).toBe(false);
  // The first click only arms it: nothing has been sent yet.
  await click(getByText("Delete lead"));
  expect(armed()).toBe(true);
  expect(calls).toHaveLength(0);

  await click(getByText("Cancel"));
  expect(armed()).toBe(false);
  expect(calls).toHaveLength(0);
  expect(pushed).toHaveLength(0);
});

test("confirming deletes the lead and leaves the page it was on", async () => {
  const requests: Array<{ url: string; method: string | undefined }> = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    requests.push({ url: String(url), method: init?.method });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;

  const { getByText } = render(<DeleteLeadButton slug="cake shop" leadId="lead/1" />);
  await click(getByText("Delete lead"));
  await click(getByText("Delete"));

  await waitFor(() => {
    expect(requests).toHaveLength(1);
  });
  // Both parts of the address are escaped: a slug with a space and an id with a slash
  // would otherwise address a different route, or none.
  expect(requests[0]?.url).toBe("/api/projects/cake%20shop/leads/lead%2F1");
  expect(requests[0]?.method).toBe("DELETE");

  // Back to the list, and the counters that just changed are re-read.
  await waitFor(() => {
    expect(pushed).toEqual(["/projects/cake shop/leads"]);
  });
  expect(refreshed).toBe(1);
});

test("a delete that fails says so and keeps the lead on screen", async () => {
  globalThis.fetch = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;

  const { getByText } = render(<DeleteLeadButton slug="cake-shop" leadId="lead-1" />);
  await click(getByText("Delete lead"));
  await click(getByText("Delete"));

  await waitFor(() => {
    expect(getByText("Could not delete the lead. Please try again.")).toBeTruthy();
  });
  // Nowhere else to go: the lead is still there, so the page stays where it is and the
  // owner can try again.
  expect(pushed).toHaveLength(0);
  expect(getByText("Delete")).toBeTruthy();
});

test("a delete that cannot reach the server reads the same as one that was refused", async () => {
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;

  const { getByText } = render(<DeleteLeadButton slug="cake-shop" leadId="lead-1" />);
  await click(getByText("Delete lead"));
  await click(getByText("Delete"));

  await waitFor(() => {
    expect(getByText("Could not delete the lead. Please try again.")).toBeTruthy();
  });
  expect(pushed).toHaveLength(0);
});
