// Search, pages of ten, selection across pages, bulk deletion with
// a partial or total failure, rows of a shared project, tiles, and the copy fallback.
// The view's memory across tabs is site-view-memory.test.tsx.
//
// The Lingui macro is compile-time only, so it is replaced by the runtime stand-in;
// assertions are about the source labels, not translations.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";

import type { OverviewProject } from "@/lib/projects/overview";
import { siteViewCookie } from "@/lib/site-view";

import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";
import { CAKE, DRAFT, NOW, PHOTOS, SERIES, SHARED, UNPUBLISHED_DRAFT } from "./helpers/overview-fixtures";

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
const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  document.cookie = siteViewCookie(null);
  globalThis.fetch = realFetch;
  releaseDom();
});

const { act, cleanup, fireEvent, render, within } = await import("@testing-library/react");
const { FilesList } = await import("@/app/app/files/files-list");

/** `count` own projects, named so that search and paging have something to tell apart. */
function many(count: number): OverviewProject[] {
  return Array.from({ length: count }, (_, i) => ({
    ...PHOTOS,
    name: `site-${String(i + 1).padStart(2, "0")}`,
    slug: `site-${i + 1}`,
  }));
}

function renderList(
  projects: OverviewProject[],
  view: "table" | "tiles" = "table",
): ReturnType<typeof render> {
  return render(<FilesList section="home" projects={projects} series={SERIES} initialView={view} now={NOW} />);
}

/** Let queued renders and the awaited deletions finish. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** Answer each DELETE by slug: a status or a thrown network error; returns the asked. */
function answerDeletes(by: Record<string, number | "throw">): string[] {
  const asked: string[] = [];
  globalThis.fetch = (async (input: Request | string | URL): Promise<Response> => {
    const slug = decodeURIComponent(String(input).split("/").pop() ?? "");
    asked.push(slug);
    const answer = by[slug];
    if (answer === "throw") throw new Error("network down");
    return new Response(null, { status: answer ?? 200 });
  }) as typeof fetch;
  return asked;
}

/** Select one project, which brings the header's select-all, and press that. */
function selectEvery(view: ReturnType<typeof render>): void {
  fireEvent.click(view.getAllByRole("checkbox", { name: /^Select (?!all)/ })[0]);
  fireEvent.click(view.getByRole("checkbox", { name: "Select all" }));
}

function names(view: ReturnType<typeof render>): string[] {
  return view
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
    .filter((text) => /^site-\d+$/.test(text));
}

beforeEach(() => {
  refreshed = 0;
  document.cookie = siteViewCookie(null);
});

afterEach(async () => {
  cleanup();
  globalThis.fetch = realFetch;
  if (realClipboard) Object.defineProperty(navigator, "clipboard", realClipboard);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

test("ten rows to a page, the range line and the pager follow the page", () => {
  const view = renderList(many(23));

  expect(names(view)).toHaveLength(10);
  expect(view.getByText("Showing 1–10 of 23")).toBeTruthy();

  fireEvent.click(view.getByRole("button", { name: "3" }));
  expect(names(view)).toEqual(["site-21", "site-22", "site-23"]);
  expect(view.getByText("Showing 21–23 of 23")).toBeTruthy();
  expect(view.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);

  fireEvent.click(view.getByRole("button", { name: "Previous page" }));
  expect(view.getByText("Showing 11–20 of 23")).toBeTruthy();
});

test("ten or fewer projects show no pager", () => {
  const view = renderList(many(10));
  expect(view.queryByRole("navigation", { name: "Pages" })).toBeNull();
});

test("search narrows by name, returns to the first page and says when nothing is found", () => {
  const view = renderList([...many(23), CAKE]);

  fireEvent.click(view.getByRole("button", { name: "2" }));
  fireEvent.change(view.getByRole("searchbox", { name: "Find a file or tag…" }), {
    target: { value: "site-2" },
  });
  // site-20…site-23: four, on the first page again.
  expect(view.getByText("Showing 1–4 of 4")).toBeTruthy();

  fireEvent.change(view.getByRole("searchbox", { name: "Find a file or tag…" }), {
    target: { value: "nope" },
  });
  expect(view.getByText("Nothing found")).toBeTruthy();
  expect(view.queryByText(/Showing/)).toBeNull();
});

test("select-all takes every found project of every page and toggles back off", () => {
  const view = renderList(many(23));

  selectEvery(view);
  expect(view.getByText("Selected: 23")).toBeTruthy();

  fireEvent.click(view.getByRole("checkbox", { name: "Select all" }));
  expect(view.queryByText(/Selected:/)).toBeNull();
});

test("a shared project has no checkbox and is left out of select-all", () => {
  const view = renderList([CAKE, SHARED, DRAFT]);

  expect(view.queryByRole("checkbox", { name: /Ivan Workshop/ })).toBeNull();
  selectEvery(view);
  expect(view.getByText("Selected: 2")).toBeTruthy();
});

test("deleting the selection asks first, then removes them and reloads the server's copy", async () => {
  const asked = answerDeletes({});
  const view = renderList(many(3));

  selectEvery(view);
  fireEvent.click(view.getByRole("button", { name: "Delete" }));
  // Nothing is sent before the confirmation.
  expect(asked).toEqual([]);
  expect(within(document.body).getByText("Delete files: 3?")).toBeTruthy();

  const dialog = within(document.body);
  const confirm = dialog.getAllByRole("button", { name: "Delete" }).pop();
  if (!confirm) throw new Error("no confirm button");
  fireEvent.click(confirm);
  await settle();

  expect(asked.sort()).toEqual(["site-1", "site-2", "site-3"]);
  expect(refreshed).toBe(1);
  expect(view.queryByText(/Selected:/)).toBeNull();
  expect(view.queryByRole("alert")).toBeNull();
});

test("a partial failure leaves the failed ones selected and says how many", async () => {
  answerDeletes({ "site-2": 500 });
  const view = renderList(many(3));

  selectEvery(view);
  fireEvent.click(view.getByRole("button", { name: "Delete" }));
  const confirm = within(document.body).getAllByRole("button", { name: "Delete" }).pop();
  if (!confirm) throw new Error("no confirm button");
  fireEvent.click(confirm);
  await settle();

  expect(view.getByRole("alert").textContent).toBe("Not deleted: 1");
  expect(view.getByText("Selected: 1")).toBeTruthy();
});

test("when nothing could be deleted the one line says so", async () => {
  answerDeletes({ "site-1": "throw", "site-2": "throw" });
  const view = renderList(many(2));

  selectEvery(view);
  fireEvent.click(view.getByRole("button", { name: "Delete" }));
  const confirm = within(document.body).getAllByRole("button", { name: "Delete" }).pop();
  if (!confirm) throw new Error("no confirm button");
  fireEvent.click(confirm);
  await settle();

  expect(view.getByRole("alert").textContent).toBe("Couldn't delete");
  expect(view.getByText("Selected: 2")).toBeTruthy();
});

test("clearing the selection brings the search field back with its text", () => {
  const view = renderList(many(3));

  fireEvent.change(view.getByRole("searchbox", { name: "Find a file or tag…" }), {
    target: { value: "site" },
  });
  selectEvery(view);
  expect(view.queryByRole("searchbox")).toBeNull();

  fireEvent.click(view.getByRole("button", { name: "Clear selection" }));
  const box = view.getByRole("searchbox", { name: "Find a file or tag…" });
  expect(box instanceof HTMLInputElement && box.value).toBe("site");
});

test("an unpublished project says «Draft» where others have «Open», and nobody is badged", () => {
  for (const shape of ["table", "tiles"] as const) {
    const view = renderList([UNPUBLISHED_DRAFT, SHARED], shape);
    expect(view.getByText("Draft")).toBeTruthy();
    expect(view.getAllByText("Open")).toHaveLength(1);
    expect(view.queryByText("Not published yet")).toBeNull();
    expect(view.queryByText("Shared")).toBeNull();
    // The role is said in words instead: a column of the table, a line of the tile.
    expect(view.getByText("Owner")).toBeTruthy();
    expect(view.getByText("Can comment")).toBeTruthy();
    cleanup();
  }
});

test("tiles show the same projects as cards", () => {
  const view = renderList([CAKE, PHOTOS, DRAFT], "tiles");
  expect(view.queryByRole("table")).toBeNull();
  for (const project of [CAKE, PHOTOS, DRAFT]) {
    expect(view.getByRole("link", { name: new RegExp(project.name) })).toBeTruthy();
  }
});

test("a tile with nothing to chart says what the empty space is for", () => {
  const view = renderList([DRAFT, { ...PHOTOS, slug: "quiet", name: "quiet-site" }], "tiles");

  expect(view.getByText("The visitors chart appears after the first publish")).toBeTruthy();
  expect(view.getByText("No visitors yet")).toBeTruthy();
});

test("the table has named columns; its select-all comes with the first selected project", () => {
  const view = renderList([CAKE, PHOTOS]);

  const headers = view.getAllByRole("columnheader");
  expect(headers.map((h) => h.textContent)).toEqual([
    "Name",
    "Author",
    "Role",
    "Tags",
    "Updated",
    "Link",
    "Actions",
  ]);
  expect(view.queryByRole("checkbox", { name: "Select all" })).toBeNull();
  fireEvent.click(view.getByRole("checkbox", { name: `Select ${CAKE.name}` }));
  const all = view.getByRole("checkbox", { name: "Select all" });
  expect(all.closest("th")?.isSameNode(headers[0])).toBe(true);
});

test("a row tells its author and the day of its newest version", () => {
  const view = renderList([CAKE, UNPUBLISHED_DRAFT, SHARED, DRAFT]);
  const cells = view
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((c) => c.textContent));
  // Recently updated first, whether published or not.
  expect(cells.map((c) => [c[1], c[4]])).toEqual([
    ["maria", "Today"],
    ["maria", "Yesterday"],
    ["ivan.petrov", "Jul 20"],
    ["maria", "Jun 30"],
  ]);
});

test("a press on a title sorts the whole list, a second one turns it around", () => {
  const view = renderList(many(23));

  fireEvent.click(view.getByRole("button", { name: "2" }));
  fireEvent.click(view.getByRole("button", { name: "Name" }));
  // Back on the first page, whose rows come from the whole list.
  expect(names(view)[0]).toBe("site-01");
  expect(view.getByRole("columnheader", { name: "Name" }).getAttribute("aria-sort")).toBe("ascending");

  fireEvent.click(view.getByRole("button", { name: "Name" }));
  expect(names(view)[0]).toBe("site-23");
  expect(view.getByRole("columnheader", { name: "Name" }).getAttribute("aria-sort")).toBe("descending");
  expect(view.getByRole("columnheader", { name: "Updated" }).getAttribute("aria-sort")).toBe("none");
});

test("tiles keep the select-all above them with its words", () => {
  const view = renderList([CAKE, PHOTOS], "tiles");

  expect(view.getByText("Select all")).toBeTruthy();
});

test("a clipboard that refuses leaves the link in a field to take by hand", async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (): Promise<void> => {
        throw new Error("denied");
      },
    },
  });
  const view = renderList([CAKE]);

  fireEvent.click(view.getAllByRole("button", { name: "Copy link" })[0]);
  await settle();

  expect(view.getByText("Couldn't copy")).toBeTruthy();
  const field = view.getByRole("textbox", { name: "Link" });
  expect(field instanceof HTMLInputElement && field.value).toBe("https://cake.example/");

  // The field lies over «Open», so leaving it has to clear the way.
  fireEvent.blur(field);
  expect(view.queryByText("Couldn't copy")).toBeNull();
});

test("without the clipboard API, as over plain http, the link is still copied", async () => {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  const realExec = document.execCommand;
  const commands: string[] = [];
  document.execCommand = (command: string): boolean => {
    commands.push(command);
    return true;
  };
  try {
    const view = renderList([CAKE]);
    fireEvent.click(view.getAllByRole("button", { name: "Copy link" })[0]);
    await settle();

    expect(commands).toEqual(["copy"]);
    expect(view.getByText("Copied")).toBeTruthy();
  } finally {
    document.execCommand = realExec;
  }
});

test("a copy that works says so", async () => {
  const written: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string): Promise<void> => {
        written.push(text);
      },
    },
  });
  const view = renderList([CAKE]);

  fireEvent.click(view.getAllByRole("button", { name: "Copy link" })[0]);
  await settle();

  expect(written).toEqual(["https://cake.example/"]);
  expect(view.getByText("Copied")).toBeTruthy();
});

test("the site list opens the project address, not a version, and nothing without one", () => {
  const view = renderList([CAKE, DRAFT]);
  const opens = view.getAllByText("Open").map((el) => el.closest("a")?.getAttribute("href"));
  expect(opens).toEqual(["https://cake.example/"]);
});
