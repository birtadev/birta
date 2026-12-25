// What the server hands to both shapes of the site list. Pure — the summaries are the fixture, and how they
// are read out of the database is tests/projects-repo.test.ts.

import { expect, test } from "bun:test";

import { forOverview } from "@/lib/projects/overview";
import type { ProjectSummary } from "@/lib/projects/repo";

// A stored version token, the shape an address is built from.
const TOKEN = "9f3c1a7e-4d2b-4c81-9a55-7e1c0b48d2f6";

// The base domain the page passes in; the addresses below are built from it.
const BASE = "pages.example";
const versionUrl = (token: string): string => `https://${token}.${BASE}`;

/** A live project that published once, on the given day, with no draft open. */
function published(slug: string, day: string, version: number): ProjectSummary {
  const at = new Date(day);
  return {
    id: `id-${slug}`,
    name: slug,
    icon: "🌐",
    slug,
    address: `${slug}.${BASE}`,
    lastPublishedAt: at,
    lastStatus: "success",
    lastVersion: version,
    lastSuccessAt: at,
    lastSuccessVersion: version,
    isLive: true,
    liveVersion: version,
    liveVersionAt: at,
    latestVersion: { number: version, token: TOKEN },
    updatedAt: at,
    author: "maria",
    shared: false,
    ownerEmail: null,
    role: "owner",
    blocked: false,
    tags: [],
  };
}

/** A project that has never published. */
function draft(slug: string): ProjectSummary {
  return {
    id: `id-${slug}`,
    name: slug,
    icon: "🌐",
    slug,
    address: `${slug}.${BASE}`,
    lastPublishedAt: null,
    lastStatus: null,
    lastVersion: null,
    lastSuccessAt: null,
    lastSuccessVersion: null,
    isLive: false,
    liveVersion: null,
    liveVersionAt: null,
    latestVersion: null,
    updatedAt: new Date("2026-07-01T00:00:00.000Z"),
    author: "maria",
    shared: false,
    ownerEmail: null,
    role: "owner",
    blocked: false,
    tags: [],
  };
}

test("a refused attempt does not reach the list: it shows the publish that went live", () => {
  const cake = published("cake", "2026-07-01T10:00:00.000Z", 6);
  const refused: ProjectSummary = {
    ...cake,
    lastPublishedAt: new Date("2026-07-27T10:12:00.000Z"),
    lastStatus: "rejected",
    lastVersion: null,
  };

  const [row] = forOverview([refused], new Map(), new Map(), versionUrl);
  expect(row?.liveVersionAt).toBe("2026-07-01T10:00:00.000Z");
  expect(row?.liveVersion).toBe(6);
  expect(row?.updatedAt).toBe("2026-07-01T10:00:00.000Z");
});

test("a connected domain becomes the address the row links to", () => {
  const cake = published("cake", "2026-07-27T10:12:00.000Z", 6);

  const [withDomain] = forOverview([cake], new Map([[cake.id, "cake.example"]]), new Map(), versionUrl);
  expect(withDomain?.domain).toBe("cake.example");
  // The standard address travels either way: it is what a draft row shows, and what
  // the site falls back to when a domain is later removed.
  expect(withDomain?.address).toBe("cake.pages.example");

  const [without] = forOverview([cake], new Map(), new Map(), versionUrl);
  expect(without?.domain).toBeNull();
});

// The badge on a row is the count for THAT project, and a project nobody wrote to
// carries none rather than a zero to render.
test("the new-lead count lands on the site it belongs to", () => {
  const cake = published("cake", "2026-07-27T10:12:00.000Z", 6);
  const photos = published("photos", "2026-07-12T09:00:00.000Z", 2);
  const list = forOverview([cake, photos], new Map(), new Map([[cake.id, 3]]), versionUrl);

  expect(list.find((p) => p.slug === "cake")?.newLeads).toBe(3);
  expect(list.find((p) => p.slug === "photos")?.newLeads).toBe(0);
});

test("a site that never published carries no publish and no version", () => {
  const [row] = forOverview([draft("new-landing")], new Map(), new Map(), versionUrl);

  expect(row?.isLive).toBe(false);
  expect(row?.liveVersionAt).toBeNull();
  expect(row?.liveVersion).toBeNull();
  expect(row?.latestVersion).toBeNull();
});

test("a blocked project cannot be edited from the list, even by its owner", () => {
  const open = draft("open");
  const blocked = { ...draft("blocked"), blocked: true };
  const list = forOverview([open, blocked], new Map(), new Map(), versionUrl);

  expect(list.find((p) => p.slug === "open")?.canEdit).toBe(true);
  expect(list.find((p) => p.slug === "blocked")?.canEdit).toBe(false);
});
