// The events feed in the panel: what a row of the feed says, and where it leads.
//
// Every row now goes somewhere, and where it goes is the point of the feature — a
// person who sees "3 leads through Feedback" has to land on those three leads
// and not on a page about them. So the assertions here are about hrefs.
//
// Queried through what `render` returns rather than through `screen`: the shared
// `screen` binds to the document that existed when @testing-library was first
// imported, and with several DOM files in one run that is not the document this file
// renders into (see helpers/dom.ts). A container is created at render time, so it is
// always the live one.
//
// The Lingui macro is compile-time only (Next transforms it, `bun test` does not), so
// the runtime stand-in renders the source labels; assertions are about those.

import { afterAll, afterEach, expect, mock, test } from "bun:test";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/projects/cake-shop");

afterAll(() => {
  releaseDom();
});

const { cleanup, render } = await import("@testing-library/react");
const { EventsFeed } = await import("@/app/app/projects/[slug]/events-feed");
type FeedEvent = Parameters<typeof EventsFeed>[0]["initialEvents"][number];
type Feed = ReturnType<typeof render>;

afterEach(() => {
  cleanup();
});

const BASE = "/projects/cake-shop";

/** The feed with these rows and nothing older. */
function feed(events: FeedEvent[]): Feed {
  return render(<EventsFeed slug="cake-shop" reviewUrl={null} initialEvents={events} initialCursor={null} />);
}

/** Everything the feed renders, as one string — a row's sentence spans several nodes. */
function textOf(view: Feed): string {
  return view.container.textContent ?? "";
}

/** The href of the link a row's text sits inside. */
function hrefOf(view: Feed, text: string): string {
  const anchor = view.getByText(text).closest("a");
  if (anchor === null) throw new Error(`"${text}" is not inside a link`);
  return anchor.getAttribute("href") ?? "";
}

test("a day's leads read as a count beside the form and open that form's leads", () => {
  const view = feed([
    {
      kind: "leads",
      at: "2026-08-21T14:20:00.000Z",
      count: 3,
      formKey: "feedback",
      formLabel: "Feedback",
    },
  ]);

  // A sentence, not a label and a count: the row reads as the thing that happened.
  expect(textOf(view)).toContain("3 leads through Feedback");
  // The Leads tab, narrowed to this form — not one lead, and not the tab unfiltered.
  expect(hrefOf(view, "Feedback")).toBe(`${BASE}/leads?form=feedback`);
});

test("a form with no title of its own is named by the key it was declared under", () => {
  const view = feed([
    { kind: "leads", at: "2026-08-21T14:20:00.000Z", count: 1, formKey: "order", formLabel: null },
  ]);
  expect(hrefOf(view, "order")).toBe(`${BASE}/leads?form=order`);
});

test("a day's messages read as a count on a version and open the versions tab", () => {
  const view = feed([{ kind: "remarks", at: "2026-08-21T13:41:00.000Z", count: 4, version: 6 }]);

  expect(textOf(view)).toContain("4 messages on v6");
  expect(hrefOf(view, "v6")).toBe(`${BASE}/versions`);
});

test("a publish is clickable too, and opens the versions tab", () => {
  const view = feed([
    {
      kind: "version",
      at: "2026-08-21T12:05:00.000Z",
      seq: 6,
      version: 6,
      description: "Fixed the prices",
    },
  ]);
  expect(textOf(view)).toContain("v6 published — Fixed the prices");
  expect(hrefOf(view, "v6")).toBe(`${BASE}/versions`);
});

test("a version published with nothing said about it just reads as published", () => {
  const view = feed([
    { kind: "version", at: "2026-08-21T12:05:00.000Z", seq: 7, version: 7, description: null },
  ]);
  // No dash trailing into an empty description.
  expect(textOf(view)).toContain("v7 published");
  expect(textOf(view)).not.toContain("—");
});

test("a version whose description is blank reads the same as one with none", () => {
  // A pre-normalisation row can hold "" — the sentence must not end in a dash.
  const view = feed([
    { kind: "version", at: "2026-08-21T12:05:00.000Z", seq: 8, version: 8, description: "   " },
  ]);
  expect(textOf(view)).toContain("v8 published");
  expect(textOf(view)).not.toContain("—");
});

test("a single message is counted in the singular", () => {
  const view = feed([{ kind: "remarks", at: "2026-08-21T13:41:00.000Z", count: 1, version: 6 }]);
  expect(textOf(view)).toContain("1 message on v6");
});

test("access handed to somebody names them and opens the access block", () => {
  const view = feed([
    { kind: "access", at: "2026-08-21T10:12:00.000Z", id: "a1", member: "Anna Smith" },
  ]);
  expect(hrefOf(view, "Access granted to Anna Smith")).toBe(`${BASE}/settings#access`);
});

test("a project with nothing on it keeps the old prompt instead of rows", () => {
  const view = feed([]);
  expect(
    view.getByText("Nothing yet — publish the project and its story will start here."),
  ).toBeDefined();
  expect(textOf(view)).not.toContain("through");
});

test("rows are grouped under the day they happened on", () => {
  const view = feed([
    { kind: "leads", at: "2026-08-21T14:20:00.000Z", count: 3, formKey: "a", formLabel: null },
    { kind: "leads", at: "2026-08-20T18:03:00.000Z", count: 1, formKey: "b", formLabel: null },
  ]);
  // A collapsed row never straddles two dates, so the day it sits under is its own.
  expect(view.getByText("Aug 21, 2026")).toBeDefined();
  expect(view.getByText("Aug 20, 2026")).toBeDefined();
});
