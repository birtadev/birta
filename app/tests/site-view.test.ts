// The remembered shape of the site list. Only the
// pure half is exercised here — coercion, the cookie strings and reading a jar of
// them — because that is where the rules live; writing them into a browser is
// checked by the panel test.

import { expect, test } from "bun:test";

import {
  asSiteView,
  DEFAULT_SITE_VIEW,
  siteViewCookie,
  siteViewFrom,
  SITE_VIEW_COOKIE,
} from "@/lib/site-view";

test("a new owner gets the table", () => {
  expect(DEFAULT_SITE_VIEW).toBe("table");
  expect(asSiteView(undefined)).toBe("table");
  expect(asSiteView(null)).toBe("table");
  expect(asSiteView("")).toBe("table");
});

test("a stored choice is honoured, anything else falls back to the default", () => {
  expect(asSiteView("tiles")).toBe("tiles");
  expect(asSiteView("table")).toBe("table");
  // A cookie is owner-writable, so an unknown value means "no choice yet" rather
  // than an error the panel has to surface.
  expect(asSiteView("grid")).toBe("table");
  expect(asSiteView("TILES")).toBe("table");
});

test("the cookie is scoped to the whole panel and outlives the browser session", () => {
  const cookie = siteViewCookie("tiles");

  expect(cookie.startsWith(`${SITE_VIEW_COOKIE}=tiles;`)).toBe(true);
  expect(cookie).toContain("Path=/");
  expect(cookie).toContain("SameSite=Lax");
  // A year, not a session: closing the browser must not lose the choice.
  expect(cookie).toMatch(/Max-Age=(\d+)/);
  const maxAge = Number(/Max-Age=(\d+)/.exec(cookie)?.[1]);
  expect(maxAge).toBeGreaterThan(60 * 60 * 24 * 300);
});

test("the name and its required attributes keep a published site from shadowing it", () => {
  // On an instance whose panel and sites share a parent domain a site
  // could otherwise set this cookie for the panel and the panel could never clear
  // it. The `__Host-` prefix forbids Domain, and demands Path=/ and Secure.
  expect(SITE_VIEW_COOKIE.startsWith("__Host-")).toBe(true);
  for (const cookie of [siteViewCookie("table"), siteViewCookie(null)]) {
    expect(cookie).toContain("; Secure");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Domain=");
  }
});

test("signing out expires the cookie instead of storing another view", () => {
  const cleared = siteViewCookie(null);

  expect(cleared.startsWith(`${SITE_VIEW_COOKIE}=;`)).toBe(true);
  expect(cleared).toContain("Max-Age=0");
  // The same Path as the write, or the browser would keep the old cookie alongside.
  expect(cleared).toContain("Path=/");
  expect(cleared).toContain("SameSite=Lax");
});

test("the jar is read pair by pair, and only the exact name counts", () => {
  expect(siteViewFrom(`${SITE_VIEW_COOKIE}=tiles`)).toBe("tiles");
  expect(siteViewFrom(`${SITE_VIEW_COOKIE}=table`)).toBe("table");
  // A pair can sit anywhere in the jar, and a browser need not put a space after
  // the separator.
  expect(siteViewFrom(`a=1;${SITE_VIEW_COOKIE}=tiles; b=2`)).toBe("tiles");
  // A neighbour whose own value contains "=" (base64 padding) must not shift where
  // the split happens.
  expect(siteViewFrom(`token=YWJj==; ${SITE_VIEW_COOKIE}=tiles`)).toBe("tiles");
});

test("a jar with nothing of ours in it says so, rather than saying the default", () => {
  // Null, not the default: the browser-side writer reads the jar back to tell a write
  // that landed from one the browser refused, and a refused write of the default view
  // would otherwise be indistinguishable from a stored one.
  expect(siteViewFrom("")).toBeNull();
  expect(siteViewFrom("a=1; b=2")).toBeNull();
  // The emptied pair a cleared cookie can linger as, and a value nobody offers.
  expect(siteViewFrom(`${SITE_VIEW_COOKIE}=`)).toBeNull();
  expect(siteViewFrom(`${SITE_VIEW_COOKIE}=grid`)).toBeNull();
  // A name that merely ends with ours is a different cookie — which is the case the
  // `__Host-` prefix exists for, so it must not be honoured by the reader either.
  expect(siteViewFrom(`x${SITE_VIEW_COOKIE}=tiles`)).toBeNull();
});
