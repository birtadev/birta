// The create form's access part: emails turn into tokens, each with a
// role, and the owner's own email is marked at once instead of failing the whole form.

import { afterAll, afterEach, expect, mock, test } from "bun:test";

import type { InviteRow } from "@/app/app/projects/new/create-access-fields";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";

mock.module("@lingui/react/macro", () => linguiStandIn);
const releaseDom = borrowDom("https://app.birta.test/app/projects/new");

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { useState } = await import("react");
const { CreateAccessFields, filledInvites } = await import("@/app/app/projects/new/create-access-fields");

afterEach(() => cleanup());
afterAll(() => releaseDom());

// What the form last received; a holder object, since the harness must not reassign outer variables.
const seen: { rows: InviteRow[] } = { rows: [] };

/** The fields with their own state, as the form holds it; `seen` mirrors the rows. */
function Harness(): React.JSX.Element {
  const [rows, setRows] = useState<InviteRow[]>([]);
  return (
    <CreateAccessFields
      access="invited"
      onAccess={() => undefined}
      linkRole="view"
      onLinkRole={() => undefined}
      rows={rows}
      onRows={(next) => {
        seen.rows = next;
        setRows(next);
      }}
      ownEmail="me@example.com"
      error={null}
    />
  );
}

test("Enter, a comma and leaving the field each turn the typed email into a token", () => {
  const view = render(<Harness />);
  const field = view.getByLabelText("Email to invite");
  fireEvent.change(field, { target: { value: "ann@example.com" } });
  fireEvent.keyDown(field, { key: "Enter" });
  fireEvent.change(field, { target: { value: "bob@example.com," } });
  fireEvent.change(field, { target: { value: "zoe@example.com" } });
  fireEvent.blur(field);
  expect(seen.rows.map((row) => row.email)).toEqual(["ann@example.com", "bob@example.com", "zoe@example.com"]);
  // A repeat of a token already there adds nothing.
  fireEvent.change(field, { target: { value: "ANN@example.com" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(seen.rows).toHaveLength(3);
});

test("the same email twice in one paste becomes one token", () => {
  const view = render(<Harness />);
  const field = view.getByLabelText("Email to invite");
  fireEvent.change(field, { target: { value: "ann@example.com, ANN@example.com," } });
  expect(seen.rows.map((row) => row.email)).toEqual(["ann@example.com"]);
});

test("Backspace in an empty field takes the last token off", () => {
  const view = render(<Harness />);
  const field = view.getByLabelText("Email to invite");
  fireEvent.change(field, { target: { value: "ann@example.com, bob@example.com," } });
  fireEvent.keyDown(field, { key: "Backspace" });
  expect(seen.rows.map((row) => row.email)).toEqual(["ann@example.com"]);
});

test("the owner's own email turns red at once, with what to do about it", () => {
  const view = render(<Harness />);
  const field = view.getByLabelText("Email to invite");
  fireEvent.change(field, { target: { value: "Me@Example.com" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(view.getByText(/that is your own email/)).toBeTruthy();
  act(() => {
    fireEvent.click(view.getByLabelText("Remove Me@Example.com"));
  });
  expect(view.queryByText(/that is your own email/)).toBeNull();
});

test("only filled emails go to the server, trimmed", () => {
  expect(filledInvites([{ email: " a@b.c ", role: "view" }, { email: "  ", role: "edit" }])).toEqual([
    { email: "a@b.c", role: "view" },
  ]);
});
