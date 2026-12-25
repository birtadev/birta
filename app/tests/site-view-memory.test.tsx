// The shape of the project list is remembered in the
// owner's browser and nowhere else. Choosing it, opening on it, adopting a switch made
// in another tab, surviving a browser that refuses the cookie, and forgetting it on the
// way out. What the list renders in either shape is files-list.test.tsx.
//
// The Lingui macro is compile-time only — Next transforms it, `bun test` does not — so
// it is replaced by the runtime stand-in in helpers/lingui-macro.tsx; assertions are
// therefore about the source labels, not translations.

import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";

import * as authClientModule from "@/lib/auth-client";

import type { OverviewProject } from "@/lib/projects/overview";
import { siteViewCookie, SITE_VIEW_COOKIE } from "@/lib/site-view";
import { readSiteView } from "@/lib/site-view-browser";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";
import { CAKE, DRAFT, NOW, PHOTOS, SERIES } from "./helpers/overview-fixtures";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app");

/**
 * Both writes go through the module: the cookie is `__Host-` prefixed, so a
 * hand-rolled string without Secure is refused outright and the test would be
 * asserting against a cookie that was never there.
 */
function forgetStoredView(): void {
  document.cookie = siteViewCookie(null);
}

/** Put this browser on a shape, the way the panel itself would. */
function storeView(view: "table" | "tiles"): void {
  document.cookie = siteViewCookie(view);
}

let refreshed = 0;
let pushed: string[] = [];

// mock.module is global to the whole run, so the rest of next/navigation is kept as
// it is (a later file importing notFound must still get the real one) and put back
// after.
const realNavigation = { ...navigation };

mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({
    refresh: () => {
      refreshed += 1;
    },
    push: (href: string) => {
      pushed.push(href);
    },
  }),
}));

// The sign-out call itself is not this file's subject: it reports success so the
// button reaches what it does afterwards. Restored below, like the router — a stub
// left in place would answer for every later file too.
const realAuthClient = { ...authClientModule };

mock.module("@/lib/auth-client", () => ({
  ...realAuthClient,
  authClient: {
    ...realAuthClient.authClient,
    signOut: async ({
      fetchOptions,
    }: {
      fetchOptions: { onSuccess: () => void; onError: () => void };
    }): Promise<void> => {
      fetchOptions.onSuccess();
    },
  },
}));

afterAll(() => {
  mock.module("@/lib/auth-client", () => realAuthClient);
  mock.module("next/navigation", () => realNavigation);
  // The cookie jar is process-global and outlives this file's DOM, so the last test
  // must not leave a year-long preference behind for whatever runs next. It goes
  // before the release, while there is still a document to write to.
  forgetStoredView();
  // Last: the restores above have to land on the real globals, not on happy-dom's.
  releaseDom();
});

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { FilesList } = await import("@/app/app/files/files-list");
const { ForgetSiteView } = await import("@/components/forget-site-view");
const { AccountMenu } = await import("@/components/account-menu");

type Project = OverviewProject;

/** The dashboard's list as the page renders it: every fixture site, in page order. */
function renderOverview(
  view: "table" | "tiles",
  projects: Project[] = [CAKE, PHOTOS, DRAFT],
): ReturnType<typeof render> {
  return render(
    <FilesList section="home" projects={projects} series={SERIES} initialView={view} now={NOW} />,
  );
}

/**
 * Let a queued render finish. Flushed rather than polled for: which test file
 * registered the DOM first decides whether React flushes such an update on its own
 * (see helpers/dom.ts), and `waitFor` would hang on the wrong side of that.
 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * Hold the tab visible for the duration of a signal, and put the document back.
 * `visibilityState` belongs to the shared document, and `borrowDom` hands back a
 * no-op release when another file registered the DOM first (helpers/dom.ts) — so a
 * pin left behind would answer for whatever runs after this file.
 */
function pinVisible(): () => void {
  const own = Object.getOwnPropertyDescriptor(document, "visibilityState");
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
  return () => {
    if (own) Object.defineProperty(document, "visibilityState", own);
    else Reflect.deleteProperty(document, "visibilityState");
  };
}

/**
 * A browser that swallows cookie writes without saying so — what a panel opened over
 * plain http does with a `__Host-` cookie. Reads come back empty, exactly as they
 * would there.
 */
function refuseCookies(): () => void {
  const own = Object.getOwnPropertyDescriptor(document, "cookie");
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => "",
    set: () => {},
  });
  return () => {
    if (own) Object.defineProperty(document, "cookie", own);
    else Reflect.deleteProperty(document, "cookie");
  };
}

/** The raw value in the jar, for telling "tiles" from "cleared". */
function storedRaw(): string | null {
  for (const part of document.cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SITE_VIEW_COOKIE) return rest.join("=");
  }
  return null;
}

beforeEach(() => {
  refreshed = 0;
  pushed = [];
  forgetStoredView();
});

afterEach(async () => {
  cleanup();
  // React can leave a normal-priority callback queued after an interaction; let it
  // drain while happy-dom is still registered.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

test("the browser's stored choice is what the list opens on", () => {
  const view = renderOverview("tiles");

  // No flash to correct: the shape arrives with the page rather than after it.
  expect(view.queryByRole("table")).toBeNull();
  expect(view.getByRole("button", { name: "Tiles" }).getAttribute("aria-pressed")).toBe("true");
});

test("choosing tiles redraws the list as cards and is remembered", () => {
  const view = renderOverview("table");

  fireEvent.click(view.getByRole("button", { name: "Tiles" }));

  expect(view.queryByRole("table")).toBeNull();
  expect(readSiteView()).toBe("tiles");
  // The dashboard the router cached was rendered under the old cookie, so it is
  // dropped — otherwise going to a project and back restores the other shape.
  expect(refreshed).toBe(1);
  // Switching the shape redraws in place; it is not a navigation.
  expect(pushed).toEqual([]);
  // The same facts, in the other shape: every site is still listed.
  for (const project of [CAKE, PHOTOS, DRAFT]) {
    expect(view.getByRole("link", { name: new RegExp(project.name) })).toBeTruthy();
  }
});

test("choosing the table again brings the rows back and is remembered", () => {
  const view = renderOverview("tiles");

  expect(view.queryByRole("table")).toBeNull();

  fireEvent.click(view.getByRole("button", { name: "Table" }));

  expect(view.getByRole("table")).toBeTruthy();
  expect(readSiteView()).toBe("table");
});

test("clicking the shape already on screen changes nothing", () => {
  const view = renderOverview("table");

  fireEvent.click(view.getByRole("button", { name: "Table" }));

  // Nothing to invalidate: the shape did not change, so no payload was dropped.
  expect(refreshed).toBe(0);
  expect(view.getByRole("table")).toBeTruthy();
});

test("a switch made in another tab is picked up on coming back to this one", async () => {
  const view = renderOverview("table");

  // Another tab switched the shape; this tab adopts it when it comes back — by
  // either signal, so both are exercised.
  storeView("tiles");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(view.queryByRole("table")).toBeNull();

  storeView("table");
  const unpin = pinVisible();
  try {
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  } finally {
    unpin();
  }
  expect(view.getByRole("table")).toBeTruthy();

  storeView("tiles");
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });

  expect(view.queryByRole("table")).toBeNull();
  expect(view.getByRole("button", { name: "Tiles" }).getAttribute("aria-pressed")).toBe("true");
  // Each adoption drops the payload this tab holds, which still said otherwise.
  expect(refreshed).toBe(3);
});

test("one switch heard through both signals redraws the list once", async () => {
  const view = renderOverview("table");
  storeView("tiles");

  // A single tab switch dispatches both events in Chrome, and the state write the
  // first handler queues is not applied by the time the second one runs — so what
  // keeps this from refreshing twice is the remembered value, not the rendered one.
  const unpin = pinVisible();
  try {
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
  } finally {
    unpin();
  }

  expect(view.queryByRole("table")).toBeNull();
  expect(refreshed).toBe(1);
});

test("a browser that refuses the cookie still switches, and is not talked out of it", async () => {
  const view = renderOverview("table");

  const restore = refuseCookies();
  try {
    fireEvent.click(view.getByRole("button", { name: "Tiles" }));
    expect(view.queryByRole("table")).toBeNull();
    // Nothing was stored, so there is no stale payload to drop: the server would
    // render the same shape it sent.
    expect(refreshed).toBe(0);

    // And coming back to the tab must not read the absent cookie as a switch back.
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(view.queryByRole("table")).toBeNull();
    expect(refreshed).toBe(0);
  } finally {
    restore();
  }
});

test("signing out forgets the shape, without waiting to arrive anywhere", async () => {
  storeView("tiles");

  // Sign out is a menu item now: open the menu, then pick it.
  const view = render(<AccountMenu placement="menu" help={null} name="" email="owner@example.com" docsHref="/docs" settingsHref="/settings" adminHref={null} />);
  fireEvent.click(view.getByRole("button", { name: /owner@example.com/ }));
  fireEvent.click(view.getByRole("menuitem", { name: "Sign out" }));

  // Cleared on the sign-out itself: the navigation that follows may never happen.
  await settle();
  expect(readSiteView()).toBe("table");
  expect(pushed).toContain("/login");
});

test("reaching the sign-in screen forgets the shape this browser asked for", () => {
  storeView("tiles");
  // The write landed, so what follows is not vacuous.
  expect(readSiteView()).toBe("tiles");

  render(<ForgetSiteView />);

  // Not only on the sign-out button: an expired session lands here too. What the
  // next visit reads is what matters — an expired cookie may linger as an empty
  // value, which is no remembered view either.
  expect(storedRaw()).not.toBe("tiles");
  expect(readSiteView()).toBe("table");
});
