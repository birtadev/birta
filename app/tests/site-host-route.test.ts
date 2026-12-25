// The app's own reading of a site's host: the same table an edge in front
// of it would keep, so an instance with a sites domain needs nothing in front but TLS.

import { expect, test } from "bun:test";

import { siteHostRoute } from "@/lib/site/host-route";

const BASE = "sites.example";
const PANEL = "panel.example";
const route = (host: string, path: string): ReturnType<typeof siteHostRoute> =>
  siteHostRoute(host, path.split("?")[0] ?? "", path.includes("?") ? path.slice(path.indexOf("?")) : "", BASE, PANEL, `https://${PANEL}`);

test("the panel's own host and machine hosts pass untouched", () => {
  expect(route(PANEL, "/")).toEqual({ kind: "pass" });
  expect(route("10.0.0.5:3000", "/api/health")).toEqual({ kind: "pass" });
  expect(route("localhost:3000", "/")).toEqual({ kind: "pass" });
  expect(route("[fdaa::3]:3000", "/api/health")).toEqual({ kind: "pass" });
  // A TLS ask reaches the app on private names.
  expect(route("app.internal:3000", "/api/tls-check")).toEqual({ kind: "pass" });
  expect(route("app:3000", "/api/tls-check")).toEqual({ kind: "pass" });
});

test("a request an edge already routed passes untouched", () => {
  expect(route(`cake.${BASE}`, "/api/site/cake/index.html")).toEqual({ kind: "pass" });
  expect(route("shop.example.com", "/api/custom/index.html")).toEqual({ kind: "pass" });
});

test("a project's host goes to its site, a folder to its start document", () => {
  expect(route(`cake.${BASE}`, "/")).toEqual({ kind: "rewrite", pathname: "/api/site/cake/index.html" });
  expect(route(`Cake.${BASE}:443`, "/img/logo.png")).toEqual({ kind: "rewrite", pathname: "/api/site/cake/img/logo.png" });
});

test("a version's host goes to its own route", () => {
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
  expect(route(`${uuid}.${BASE}`, "/")).toEqual({ kind: "rewrite", pathname: `/api/preview/${uuid}/index.html` });
});

test("the sites domain and its www lead to the panel", () => {
  expect(route(BASE, "/x?a=1")).toEqual({ kind: "redirect", location: `https://${PANEL}/x?a=1` });
  expect(route(`www.${BASE}`, "/")).toEqual({ kind: "redirect", location: `https://${PANEL}/` });
});

test("any other host is somebody's own domain", () => {
  expect(route("shop.example.com", "/about/")).toEqual({ kind: "rewrite", pathname: "/api/custom/about/index.html" });
});

test("a sites domain under a local name still routes its sites", () => {
  const local = (host: string): ReturnType<typeof siteHostRoute> =>
    siteHostRoute(host, "/", "", "demo.localhost", "panel.localhost", "http://panel.localhost:3000");
  expect(local("cake.demo.localhost:3000")).toEqual({ kind: "rewrite", pathname: "/api/site/cake/index.html" });
  expect(local("panel.localhost:3000")).toEqual({ kind: "pass" });
});
