// The dashboard's sites as the server hands them to the list. Shared by the
// two panel test files so a row, a card and the shape the list is remembered in are
// all described by the same sites: one on its own domain with traffic and an open
// draft above what it serves, one live but quiet, one never published — and one
// somebody else shared. Tags: two sites share "client a", one
// also carries "draft"; the shared one is only commented on, so its tags are read-only.

import type { ProjectSeries } from "@/lib/analytics/response";
import type { OverviewProject } from "@/lib/projects/overview";

export const CAKE: OverviewProject = {
  name: "Pâtisserie Maria",
  icon: "🌐",
  slug: "cake",
  address: "cake.pages.example",
  // A verified domain is the address the site answers on; one still waiting for DNS
  // never reaches the dashboard, so a row can only ever link to a working address.
  domain: "cake.example",
  isLive: true,
  liveVersionAt: "2026-07-27T10:12:00.000Z",
  liveVersion: 6,
  // An open draft stands above the published version, so the newest
  // version is not the one the address serves — the case the list's one action is
  // about.
  latestVersion: { number: 7, url: "https://cake-v7--9f3c1a7e4d2b4c819a557e1c0b48d2f6.pages.example" },
  updatedAt: "2026-07-28T09:00:00.000Z",
  author: "maria",
  shared: false,
  role: "owner",
  blocked: false,
  tags: ["client a", "draft"],
  canEdit: true,
  // Somebody is waiting on this one: the badge's case.
  newLeads: 3,
};

export const PHOTOS: OverviewProject = {
  name: "photo-portfolio",
  icon: "🌐",
  slug: "photos",
  address: "photos.pages.example",
  domain: null,
  isLive: true,
  liveVersionAt: "2026-07-12T09:00:00.000Z",
  liveVersion: 2,
  // No draft open: the newest version is the one being served.
  latestVersion: { number: 2, url: "https://photos-v2--2b8d54c01f6a4e398c7d3a90f5b1e774.pages.example" },
  updatedAt: "2026-07-12T09:00:00.000Z",
  author: "maria",
  shared: false,
  role: "owner",
  blocked: false,
  tags: ["client a"],
  canEdit: true,
  newLeads: 0,
};

export const DRAFT: OverviewProject = {
  name: "new-landing",
  icon: "🌐",
  slug: "new-landing",
  address: "new-landing.pages.example",
  domain: null,
  isLive: false,
  liveVersionAt: null,
  liveVersion: null,
  // Nothing built yet — not even a draft, so the card has no address to offer.
  latestVersion: null,
  updatedAt: "2026-06-30T12:00:00.000Z",
  author: "maria",
  shared: false,
  role: "owner",
  blocked: false,
  tags: [],
  canEdit: true,
  newLeads: 0,
};

// Somebody else's project, shared with this account: an ordinary live site in every
// respect but the role it is opened with.
export const SHARED: OverviewProject = {
  name: "Ivan Workshop",
  icon: "🌐",
  slug: "workshop",
  address: "workshop.pages.example",
  domain: null,
  isLive: true,
  liveVersionAt: "2026-07-20T08:00:00.000Z",
  liveVersion: 3,
  latestVersion: { number: 3, url: "https://workshop-v3--6e0af21973b445d8a1e2c48d90f6b355.pages.example" },
  updatedAt: "2026-07-20T08:00:00.000Z",
  author: "ivan.petrov",
  shared: true,
  role: "comment",
  blocked: false,
  tags: ["client a"],
  canEdit: false,
  newLeads: 0,
};

// A project whose agent has opened a draft but published nothing: the one case where
// the list offers a version while the site itself is not up.
export const UNPUBLISHED_DRAFT: OverviewProject = {
  name: "studio-vega",
  icon: "🌐",
  slug: "studio-vega",
  address: "studio-vega.pages.example",
  domain: null,
  isLive: false,
  liveVersionAt: null,
  liveVersion: null,
  latestVersion: {
    number: 1,
    url: "https://studio-vega-v1--4d9f0e578c3a4b2197e61f05ba8d63c2.pages.example",
  },
  updatedAt: "2026-07-27T18:00:00.000Z",
  author: "maria",
  shared: false,
  role: "owner",
  blocked: false,
  tags: [],
  canEdit: true,
  newLeads: 0,
};

// The moment the lists are read at: the evening of the newest update above.
export const NOW = "2026-07-28T20:00:00.000Z";

export const SERIES: ProjectSeries[] = [
  {
    slug: "cake",
    points: [
      { date: "2026-07-25", visitors: 120 },
      { date: "2026-07-26", visitors: 240 },
      { date: "2026-07-27", visitors: 269 },
    ],
    total: 629,
    prevTotal: 500,
  },
  // Live, but nothing measured in the window: the row draws no curve.
  { slug: "photos", points: [], total: 0, prevTotal: 0 },
];
