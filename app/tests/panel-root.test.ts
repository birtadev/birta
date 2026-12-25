// An instance's panel lives at the root of its address, and /app is no address at all.

import { expect, test } from "bun:test";
import { NextRequest } from "next/server";

import { routePage } from "@/extensions/routes";

/** The page an address is drawn by; null when it is left as it is. */
function drawnBy(pathname: string): string | null {
  const to = routePage(new NextRequest(`https://instance.example${pathname}`)).headers.get("x-middleware-rewrite");
  return to === null ? null : new URL(to).pathname + new URL(to).search;
}

test("the panel's pages answer at the root", () => {
  expect(drawnBy("/")).toBe("/app");
  expect(drawnBy("/files?q=cake")).toBe("/app/files?q=cake");
  expect(drawnBy("/projects/cake/versions")).toBe("/app/projects/cake/versions");
  expect(drawnBy("/settings")).toBe("/app/settings");
  expect(drawnBy("/admin/people")).toBe("/app/admin/people");
});

test("/app is not an address of a fixture, at any depth", () => {
  expect(drawnBy("/app")).toBe("/_nowhere");
  expect(drawnBy("/app/projects/cake")).toBe("/_nowhere");
});

test("the other pages keep their own addresses", () => {
  for (const path of ["/login", "/banned", "/access/cake", "/invite/x", "/projectsx", "/blog"]) {
    expect(drawnBy(path)).toBeNull();
  }
});
