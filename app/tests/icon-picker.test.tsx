// The project's icon is chosen from a grid beside the name, never typed.

import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/projects/new");

afterAll(() => {
  releaseDom();
});

const { act, cleanup, fireEvent, render, within } = await import("@testing-library/react");
const { IconPicker } = await import("@/components/icon-picker");

afterEach(async () => {
  cleanup();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

test("the button shows the current icon and there is no text field to type one into", () => {
  const view = render(<IconPicker value="🍰" onChange={() => {}} />);

  expect(view.getByRole("button", { name: "Project icon" }).textContent).toBe("🍰");
  expect(view.queryByRole("textbox")).toBeNull();
});

test("choosing an icon from the grid reports it", async () => {
  const picked: string[] = [];
  const view = render(<IconPicker value="🌐" onChange={(icon) => picked.push(icon)} />);

  fireEvent.click(view.getByRole("button", { name: "Project icon" }));
  await settle();
  fireEvent.click(within(document.body).getByRole("option", { name: "🍰" }));

  expect(picked).toEqual(["🍰"]);
});

test("an icon the grid does not list, set through the agent, is still shown as current", async () => {
  const view = render(<IconPicker value="🦄" onChange={() => {}} />);

  fireEvent.click(view.getByRole("button", { name: "Project icon" }));
  await settle();

  const current = within(document.body).getByRole("option", { name: "🦄" });
  expect(current.getAttribute("aria-selected")).toBe("true");
});
