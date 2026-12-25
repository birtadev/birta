// The copy affordance beside a version's Preview link: it puts the same address the
// link opens on the clipboard, and says so until the confirmation lapses.
//
// The Lingui macro is compile-time only — Next transforms it, `bun test` does not — so
// it is replaced by the runtime stand-in in helpers/lingui-macro.tsx; the button is
// found by the source label, not by a translation.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/projects/cake/versions");

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { CopyLinkButton } = await import("@/app/app/projects/[slug]/versions/copy-link-button");

const PREVIEW = "https://v3abc.pages.example";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
const writeText = mock(async (_text: string): Promise<void> => undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
});

afterEach(async () => {
  cleanup();
  // React can leave a normal-priority callback queued after an interaction; let it
  // drain while happy-dom is still registered.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

afterAll(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
  // Last: the restore above has to land on the real global, not on happy-dom's copy.
  releaseDom();
});

test("clicking copies the version's preview address and confirms it", async () => {
  const view = render(<CopyLinkButton url={PREVIEW} />);

  fireEvent.click(view.getByLabelText("Copy link"));

  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText.mock.calls[0]?.[0]).toBe(PREVIEW);
  // The confirmation lands in the continuation after the clipboard promise, so that
  // promise is awaited and the render it queues is then flushed explicitly, rather
  // than waited for: `waitFor` polls for a change React may be holding in its act
  // queue, and whether that ever flushes on its own depends on which test file
  // registered the DOM first (see helpers/dom.ts) — a hang with no relation to what
  // this test is about.
  await act(async () => {
    // Awaiting the clipboard promise the component awaited hands the turn to its
    // continuation; being inside act is what lets the render it queues land.
    await writeText.mock.results[0]?.value;
  });
  expect(view.getByLabelText("Link copied")).toBeTruthy();
});

test("a denied clipboard leaves the button offering the copy again", async () => {
  writeText.mockImplementationOnce(() => Promise.reject(new Error("denied")));
  const view = render(<CopyLinkButton url={PREVIEW} />);

  fireEvent.click(view.getByLabelText("Copy link"));

  // No error surface and no false confirmation: the address is still reachable
  // through the link the button sits next to. Flushed the same way as the success
  // case — `waitFor` here would be satisfied by the synchronous call itself, before
  // the rejection has been handled at all.
  expect(writeText).toHaveBeenCalledTimes(1);
  await act(async () => {
    // allSettled: the rejection is the component's to swallow, the test only needs
    // the turn it happens on.
    await Promise.allSettled([writeText.mock.results[0]?.value]);
  });
  expect(view.getByLabelText("Copy link")).toBeTruthy();
});
