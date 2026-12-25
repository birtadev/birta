// Who may write to the panel's API, and what headers the panel's pages carry.

import { expect, test } from "bun:test";
import { NextRequest } from "next/server";

import { isForeignWrite, middleware } from "@/middleware";

const PANEL = "panel.example";

test("a write from another origin is refused, a sibling host included", () => {
  expect(isForeignWrite("POST", "/api/projects", "https://evil.example", PANEL)).toBe(true);
  expect(isForeignWrite("DELETE", "/api/projects/cake", "https://cake.panel.example", PANEL)).toBe(true);
  expect(isForeignWrite("PUT", "/api/admin/users/u1/ban", "null", PANEL)).toBe(true);
  expect(isForeignWrite("PATCH", "/api/account/webhooks/w1", "not an origin", PANEL)).toBe(true);
});

test("the panel's own pages and callers that are not browsers write as before", () => {
  expect(isForeignWrite("POST", "/api/projects", `https://${PANEL}`, PANEL)).toBe(false);
  expect(isForeignWrite("POST", "/api/projects", null, PANEL)).toBe(false);
});

test("reads and the routes that check their own callers are left alone", () => {
  expect(isForeignWrite("GET", "/api/projects", "https://evil.example", PANEL)).toBe(false);
  for (const path of ["/mcp", "/api/auth/sign-in/email", "/api/uploads/t0ken", "/api/site/cake/form", "/api/projectsx"]) {
    expect(isForeignWrite("POST", path, "https://evil.example", PANEL)).toBe(false);
  }
});

test("the refusal comes before any handler, as 403", async () => {
  const req = new NextRequest(`https://${PANEL}/api/projects/cake`, {
    method: "DELETE",
    headers: { origin: "https://cake.panel.example", host: PANEL },
  });
  const res = middleware(req);
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ code: "forbidden" });
});

test("a panel page may be framed only by the panel and is not sniffed", () => {
  const res = middleware(new NextRequest(`https://${PANEL}/login`, { headers: { host: PANEL } }));
  expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'self'");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
});

test("a site's page on an address of one host keeps its own headers", () => {
  const res = middleware(new NextRequest(`https://${PANEL}/s/cake/`, { headers: { host: PANEL } }));
  expect(res.headers.get("content-security-policy")).toBeNull();
});
