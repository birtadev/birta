// The two ways a round of edits ends from the panel. Both are behind a
// confirmation, and the first click must not do anything: publishing moves what every
// visitor sees, discarding loses the round and the remarks left on it.
//
// The Lingui macro is compile-time only — Next transforms it, `bun test` does not —
// so it is replaced by the runtime stand-in; controls are found by the source label.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as navigation from "next/navigation";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";

mock.module("@lingui/react/macro", () => linguiStandIn);
// Module mocks are global to the whole run, so the real module is snapshotted here
// and put back in afterAll. The component refreshes the tab it sits on; the router
// itself is not what this is about.
const realNavigation = { ...navigation };
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({ refresh: () => undefined }),
}));

const realFetch = globalThis.fetch;
const releaseDom = borrowDom("https://app.example.test/app/projects/cake/versions");

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { DraftActions } = await import("@/app/app/projects/[slug]/draft-actions");

const VERSION = 8;

/** Both states stay mounted so the reveal can animate, so labels come in pairs. */
function nth(elements: HTMLElement[], index: number): HTMLElement {
  const element = elements[index];
  if (!element) throw new Error(`No element ${index} among ${elements.length}`);
  return element;
}

let calls: Array<{ url: string; method: string }>;
let answer: () => Response;

beforeEach(() => {
  calls = [];
  answer = () => new Response(JSON.stringify({ status: "published" }), { status: 200 });
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET" });
    return answer();
  }) as unknown as typeof fetch;
});

afterEach(async () => {
  cleanup();
  // React can leave a normal-priority callback queued after an interaction; let it
  // drain while happy-dom is still registered.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  globalThis.fetch = realFetch;
  // Last: the restore above has to land on the real global, not on happy-dom's copy.
  releaseDom();
});

test("publishing takes two clicks, and the second one is what publishes", async () => {
  const view = render(<DraftActions slug="cake" version={VERSION} />);

  // The idle control is the first "Publish", the confirming one the second.
  fireEvent.click(nth(view.getAllByText("Publish"), 0));
  expect(calls).toHaveLength(0);

  await act(async () => {
    fireEvent.click(nth(view.getAllByText("Publish"), 1));
  });
  expect(calls).toEqual([
    { url: `/api/projects/cake/versions/${VERSION}/publish`, method: "POST" },
  ]);
});

test("discarding takes two clicks, and says what is lost before the second", async () => {
  const view = render(<DraftActions slug="cake" version={VERSION} />);

  // Until discard is armed the question on offer is the publish one; arming swaps it
  // for the one that names what a discard costs.
  expect(view.queryByText(/gone for good/)).toBeNull();
  fireEvent.click(view.getByText("Discard"));
  expect(calls).toHaveLength(0);
  expect(view.getByText(/gone for good/)).toBeTruthy();

  await act(async () => {
    fireEvent.click(nth(view.getAllByText("Discard"), 1));
  });
  expect(calls).toEqual([{ url: `/api/projects/cake/versions/${VERSION}`, method: "DELETE" }]);
});

test("cancelling puts the actions back and asks for nothing", async () => {
  const view = render(<DraftActions slug="cake" version={VERSION} />);

  fireEvent.click(view.getByText("Discard"));
  await act(async () => {
    fireEvent.click(view.getByText("Cancel"));
  });

  expect(calls).toHaveLength(0);
  expect(view.queryByText(/gone for good/)).toBeNull();
});

test("a refused publish shows the server's own sentence, whole", async () => {
  const refusal =
    "The draft can't be published (1 blocking issue(s)):\n- No index.html at the site root.";
  answer = () => new Response(JSON.stringify({ error: refusal }), { status: 400 });
  const view = render(<DraftActions slug="cake" version={VERSION} />);

  fireEvent.click(nth(view.getAllByText("Publish"), 0));
  await act(async () => {
    fireEvent.click(nth(view.getAllByText("Publish"), 1));
  });

  // Everything in the way, as the server worded it — not a generic "try again".
  expect(view.getByText(/No index\.html at the site root/)).toBeTruthy();
});
