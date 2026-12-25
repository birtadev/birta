// Tags in the project lists: the "Tags" column, the filter by tags, the editor and its
// saves, and what a selection or a role switches off. The rules themselves are in
// panel-tags-lib.test.ts; here only what the list does with them.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";

import type { OverviewProject } from "@/lib/projects/overview";
import { siteViewCookie } from "@/lib/site-view";

import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";
import { CAKE, DRAFT, NOW, PHOTOS, SERIES, SHARED } from "./helpers/overview-fixtures";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/files");

let refreshed = 0;
const realNavigation = { ...navigation };
mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({
    refresh: () => {
      refreshed += 1;
    },
    push: () => {},
  }),
}));

const realFetch = globalThis.fetch;

afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  document.cookie = siteViewCookie(null);
  globalThis.fetch = realFetch;
  releaseDom();
});

const { act, cleanup, fireEvent, render, within } = await import("@testing-library/react");
const { FilesList } = await import("@/app/app/files/files-list");

function renderList(projects: OverviewProject[], view: "table" | "tiles" = "table"): ReturnType<typeof render> {
  return render(<FilesList section="home" projects={projects} series={SERIES} initialView={view} now={NOW} />);
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** Answer every PATCH with one response; returns the bodies sent. */
function answerSaves(status: number, body: unknown): unknown[] {
  const sent: unknown[] = [];
  globalThis.fetch = (async (_input: unknown, init?: RequestInit): Promise<Response> => {
    sent.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return sent;
}

function rowNames(view: ReturnType<typeof render>): string[] {
  return [CAKE, PHOTOS, DRAFT, SHARED].map((p) => p.name).filter((name) => view.queryByRole("link", { name }) !== null);
}

beforeEach(() => {
  refreshed = 0;
  document.cookie = siteViewCookie(null);
});

afterEach(async () => {
  cleanup();
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

test("the column shows each project's tags in order; an untagged one has an empty cell", () => {
  const view = renderList([CAKE, DRAFT]);
  const cake = view.getByTestId("tags-cake");
  expect(within(cake).getAllByRole("button").map((b) => b.textContent)).toEqual(["client a", "draft"]);
  expect(view.getByTestId("tags-new-landing").textContent).toBe("");
});

test("a tag goes into the filter by the field; the list keeps projects with all of them", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.click(within(view.getByTestId("tags-photos")).getByRole("button", { name: "Filter by client a" }));
  expect(rowNames(view)).toEqual([CAKE.name, PHOTOS.name]);
  const filter = view.getByRole("list", { name: "Tag filter" });
  expect(filter.textContent).toBe("client a");

  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  expect(rowNames(view)).toEqual([CAKE.name]);
  // A second press of a chosen tag adds nothing.
  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  expect(within(view.getByRole("list", { name: "Tag filter" })).getAllByRole("listitem")).toHaveLength(2);

  fireEvent.click(view.getByRole("button", { name: "Remove draft from the filter" }));
  fireEvent.click(view.getByRole("button", { name: "Remove client a from the filter" }));
  expect(rowNames(view)).toEqual([CAKE.name, PHOTOS.name, DRAFT.name]);
  expect(view.queryByRole("list", { name: "Tag filter" })).toBeNull();
});

test("the search finds a project by a tag's text", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.change(view.getByRole("searchbox", { name: "Find a file or tag…" }), { target: { value: "DRAFT" } });
  expect(rowNames(view)).toEqual([CAKE.name]);
});

test("the filter outlives the switch to tiles and still narrows them", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  fireEvent.click(view.getByRole("button", { name: "Tiles" }));
  expect(rowNames(view)).toEqual([CAKE.name]);
  expect(view.getByRole("list", { name: "Tag filter" })).toBeTruthy();
});

test("during a selection tags do nothing, the filter hides but keeps filtering", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by client a" }));
  fireEvent.click(view.getByRole("checkbox", { name: `Select ${CAKE.name}` }));
  expect(view.queryByRole("list", { name: "Tag filter" })).toBeNull();
  expect(rowNames(view)).toEqual([CAKE.name, PHOTOS.name]);

  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  fireEvent.click(view.getByTestId("tags-cake"));
  expect(rowNames(view)).toEqual([CAKE.name, PHOTOS.name]);
  expect(view.queryByRole("textbox", { name: "Add a tag…" })).toBeNull();

  fireEvent.click(view.getByRole("button", { name: "Clear selection" }));
  expect(view.getByRole("list", { name: "Tag filter" }).textContent).toBe("client a");
});

test("select-all minds only the projects that pass the filter", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  fireEvent.click(view.getByRole("checkbox", { name: `Select ${CAKE.name}` }));
  fireEvent.click(view.getByRole("checkbox", { name: "Select all" }));
  expect(view.queryByText(/Selected:/)).toBeNull();
  fireEvent.click(view.getByRole("checkbox", { name: `Select ${CAKE.name}` }));
  expect(view.getByText("Selected: 1")).toBeTruthy();
});

test("the free space of the cell opens the editor; a typed tag is saved and shown", async () => {
  const view = renderList([CAKE, PHOTOS, DRAFT]);
  fireEvent.click(view.getByTestId("tags-new-landing"));
  const field = await view.findByRole("textbox", { name: "Add a tag…" });

  // The matching tags under the field come from the person's other projects.
  fireEvent.change(field, { target: { value: "cli" } });
  expect(view.getByRole("button", { name: "client a" })).toBeTruthy();

  const sent = answerSaves(200, { tags: ["promo"] });
  fireEvent.change(field, { target: { value: "  Promo " } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settle();
  expect(sent).toEqual([{ add: "promo" }]);
  expect(within(view.getByTestId("tags-new-landing")).getByRole("button").textContent).toBe("promo");
  expect((view.getByRole("textbox", { name: "Add a tag…" }) as HTMLInputElement).value).toBe("");
});

test("an empty tag is refused without a save; a failed save keeps the text and says so", async () => {
  const view = renderList([CAKE]);
  fireEvent.click(view.getByTestId("tags-cake"));
  const field = await view.findByRole("textbox", { name: "Add a tag…" });
  const sent = answerSaves(500, {});
  fireEvent.keyDown(field, { key: "Enter" });
  expect(view.getByRole("alert").textContent).toBe("A tag can't be empty");
  expect(sent).toEqual([]);

  fireEvent.change(field, { target: { value: "promo" } });
  expect(view.queryByRole("alert")).toBeNull();
  fireEvent.keyDown(field, { key: "Enter" });
  await settle();
  expect(view.getByRole("alert").textContent).toBe("Couldn't save tags");
  expect((field as HTMLInputElement).value).toBe("promo");
  expect(within(view.getByTestId("tags-cake")).getAllByRole("button")).toHaveLength(2);
});

test("a project at the limit has the field off with the limit beside it", async () => {
  const view = renderList([{ ...CAKE, tags: ["a", "b", "c", "d", "e"] }]);
  fireEvent.click(view.getByTestId("tags-cake"));
  const field = await view.findByRole("textbox", { name: "Add a tag…" });
  expect(field.hasAttribute("disabled")).toBe(true);
  expect(view.getByText("Up to 5 tags")).toBeTruthy();
});

test("removing the tag the list is filtered by takes the project out and closes the editor", async () => {
  const view = renderList([CAKE, PHOTOS]);
  fireEvent.click(within(view.getByTestId("tags-cake")).getByRole("button", { name: "Filter by draft" }));
  fireEvent.click(view.getByTestId("tags-cake"));
  await view.findByRole("textbox", { name: "Add a tag…" });
  answerSaves(200, { tags: ["client a"] });
  fireEvent.click(view.getByRole("button", { name: "Remove tag draft" }));
  await settle();
  expect(view.getByText("Nothing found")).toBeTruthy();
  expect(view.queryByRole("textbox", { name: "Add a tag…" })).toBeNull();
});

test("a project gone meanwhile closes the editor and reloads the list", async () => {
  const view = renderList([CAKE]);
  fireEvent.click(view.getByTestId("tags-cake"));
  await view.findByRole("textbox", { name: "Add a tag…" });
  answerSaves(404, {});
  fireEvent.click(view.getByRole("button", { name: "Remove tag draft" }));
  await settle();
  expect(refreshed).toBe(1);
  expect(view.queryByRole("textbox", { name: "Add a tag…" })).toBeNull();
});

test("a commenter's cell opens nothing, and only the table's menu offers «Tags» to an editor", async () => {
  const view = renderList([CAKE, SHARED]);
  fireEvent.click(view.getByTestId("tags-workshop"));
  expect(view.queryByRole("textbox", { name: "Add a tag…" })).toBeNull();

  fireEvent.click(view.getByRole("button", { name: `Actions for ${SHARED.name}` }));
  await settle();
  expect(view.queryByRole("menuitem", { name: "Tags" })).toBeNull();
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await settle();

  fireEvent.click(view.getByRole("button", { name: `Actions for ${CAKE.name}` }));
  fireEvent.click(await view.findByRole("menuitem", { name: "Tags" }));
  await settle();
  expect(await view.findByRole("textbox", { name: "Add a tag…" })).toBeTruthy();
});

test("the tiles' menu has no «Tags»", async () => {
  const view = renderList([CAKE], "tiles");
  fireEvent.click(view.getByRole("button", { name: `Actions for ${CAKE.name}` }));
  await view.findByRole("menuitem", { name: "Settings" });
  expect(view.queryByRole("menuitem", { name: "Tags" })).toBeNull();
});
