import { expect, test } from "bun:test";

import {
  createdMessage,
  versionCommentsText,
  createRejectionMessage,
  formatStats,
  noSuchProjectMessage,
  publishedReviewNote,
  renamedMessage,
  accessRevokedMessage,
  ownerOnlyMessage,
  projectLine,
  versionLabel,
  type StatsData,
} from "@/lib/publish";

// --- publish: the full client path as one pure call --------------------------

test("versionLabel renders the live marker, the note and the address, and no internal id", () => {
  const line = versionLabel({
    id: "tok-2",
    number: 2,
    createdAt: "2026-06-10T18:02:00Z",
    description: "added a pricing block",
    active: true,
    previewUrl: "http://tok-2.pages.example",
  });
  // The address is described by what it is FOR — the page remarks are marked on —
  // before who may open it: a version address opens only for the owner and the members
  // whatever the general access is, and an agent given only the
  // caveat keeps it to itself.
  expect(line).toBe(
    "version 2 (2026-06-10 18:02 UTC) — live now — added a pricing block\n" +
      "  Address of this version — remarks are marked on that page (read them with " +
      "list_version_comments). It opens only for the owner and the project's members, signed in, " +
      "whatever the project says about who opens the site — anyone else is asked to sign in or to " +
      "request access: http://tok-2.pages.example",
  );
  // Every operation takes the NUMBER, so the token is not printed for a
  // model to reach for instead.
  expect(line).not.toContain("tok-2\n");
  expect(
    versionLabel({ id: "t", number: null, createdAt: null, description: null, active: false, previewUrl: null }),
  ).toBe("version ? (unknown time)");
});

test("versionLabel does not offer a past version for remarks", () => {
  // Only the live version takes remarks; a past one only sends the reader on.
  const line = versionLabel({
    id: "tok-1",
    number: 1,
    createdAt: "2026-06-09T18:02:00Z",
    description: null,
    active: false,
    previewUrl: "http://tok-1.pages.example",
  });
  expect(line).toBe(
    "version 1 (2026-06-09 18:02 UTC)\n" +
      "  Address of this past version — it shows the site as it was and takes no remarks: http://tok-1.pages.example",
  );
});

test("versionLabel names who uploaded a version, and only where there is an author", () => {
  // In a shared project each version says whose work it is; on a project
  // one person works on, nothing is carried and the line reads exactly as before.
  const shared = versionLabel({
    id: "tok-3",
    number: 3,
    createdAt: "2026-08-19T09:00:00Z",
    description: null,
    active: false,
    previewUrl: null,
    author: "anna@mail.com",
  });
  expect(shared).toBe("version 3 (2026-08-19 09:00 UTC) — by anna@mail.com");
  expect(
    versionLabel({
      id: "tok-3",
      number: 3,
      createdAt: "2026-08-19T09:00:00Z",
      description: null,
      active: false,
      previewUrl: null,
      author: null,
    }),
  ).toBe("version 3 (2026-08-19 09:00 UTC)");
});

// --- version remarks as an agent reads them ------------------

test("versionCommentsText marks a guest's signature and leaves an account's alone", () => {
  const text = versionCommentsText("version 7", [
    {
      number: 1,
      page: "/",
      element: "h1 · «Ceramics»",
      selector: "html > body > h1",
      resolved: false,
      messages: [
        { author: "Max", at: "2026-08-26T14:20:00Z", edited: false, body: "Make it shorter" },
        {
          author: "Swift Toucan",
          guest: true,
          at: "2026-08-26T14:31:00Z",
          edited: false,
          body: "A phone number here",
        },
      ],
    },
  ]);
  expect(text).toContain("Swift Toucan (guest) ·");
  // An account is not marked at all — the mark means something only if it is rare.
  expect(text).toContain("Max · ");
  expect(text).not.toContain("Max (guest)");
});

test("versionCommentsText names a document block's file and its source text", () => {
  const thread = {
    number: 2,
    page: "/notes/plan.md",
    element: "p · «Details»",
    selector: "[data-birta-doc] > p:nth-of-type(1)",
    resolved: false,
    messages: [{ author: "Max", at: "2026-09-29T10:00:00Z", edited: false, body: "Shorter" }],
  };
  const placed = versionCommentsText("version 3", [
    { ...thread, document: { path: "notes/plan.md", block: "Details\nover two lines" } },
  ]);
  expect(placed).toContain("  document: notes/plan.md");
  expect(placed).toContain("    | Details\n    | over two lines");
  const gone = versionCommentsText("version 3", [
    { ...thread, document: { path: null, block: "Details" } },
  ]);
  expect(gone).toContain("no longer on this version");
  expect(versionCommentsText("version 3", [thread])).not.toContain("document:");
});

// --- sharing wording ----------------------------------------------

test("projectLine carries both identities, and names the owner of a shared project", () => {
  const own = {
    name: "Pâtisserie Maria",
    slug: "cake-shop",
    address: "cake-shop.pages.example",
    lastPublishedAt: null,
    lastStatus: null,
  };
  expect(projectLine(own)).toBe(
    "- Pâtisserie Maria — address: cake-shop — site: cake-shop.pages.example (not published yet)",
  );
  // A shared one says so and by whom — the agent has to be able to tell "your site"
  // from "a site you were let into".
  expect(projectLine({ ...own, shared: true, ownerEmail: "max@mail.com" })).toBe(
    "- Pâtisserie Maria — address: cake-shop — site: cake-shop.pages.example (not published yet)" +
      " — shared with you by max@mail.com",
  );
  // Shared, but the owner's email did not come through: still marked as shared.
  expect(projectLine({ ...own, shared: true, ownerEmail: null })).toContain(
    "shared with you by its owner",
  );
});

test("the sharing refusals say what happened and what is still the caller's", () => {
  // Not "no such project": whoever reads this had access, so a typo hunt is the
  // wrong thing to send them on.
  const revoked = accessRevokedMessage("cake-shop");
  expect(revoked).toContain("no longer have access");
  expect(revoked).toContain("cake-shop");
  expect(revoked).toContain("stays part of the project");
  expect(revoked).toContain("share it with you again");

  const ownerOnly = ownerOnlyMessage();
  expect(ownerOnly).toContain("Only the project's owner");
  // It names what is not theirs and what is, so the agent stops retrying and says
  // something useful — the settings as a group, and reading them as theirs.
  expect(ownerOnly).toContain("deleting published versions or the project");
  expect(ownerOnly).toContain("who has access and with which role");
  expect(ownerOnly).toContain("who opens the site, the password, indexing");
  expect(ownerOnly).toContain("Reading the settings is yours");
});

// --- create-project wording ---------------------------------------

test("createRejectionMessage words each refusal reason for the agent", () => {
  expect(createRejectionMessage("invalid")).toContain("site address");
  expect(createRejectionMessage("reserved")).toContain("reserved");
  expect(createRejectionMessage("taken")).toContain("already taken");
  // The double hyphen says what is reserved and what to do instead: the alphabet
  // sentence would be true and useless, since every character alone is allowed.
  expect(createRejectionMessage("double_hyphen")).toContain("two hyphens in a row");
  expect(createRejectionMessage("double_hyphen")).toContain("single hyphens");
  // The name refusals must talk about the name, the address ones about the
  // address — the agent has to know which one to change.
  expect(createRejectionMessage("name_invalid")).toContain("name");
  expect(createRejectionMessage("name_taken")).toContain("name");
  expect(createRejectionMessage("no_address")).toContain("address explicitly");
});

test("createdMessage names the project, its address and its future site", () => {
  const msg = createdMessage(
    "Pâtisserie Maria",
    "patisserie-maria",
    "patisserie-maria.pages.example",
    { access: "invited", linkRole: "view", indexing: false, invited: [], mail: true },
  );
  expect(msg).toContain('"Pâtisserie Maria"');
  expect(msg).toContain("patisserie-maria.pages.example");
  // The address is what the other tools take, so the line has to hand it over.
  expect(msg).toContain('Pass "patisserie-maria" as the project');
});

test("createdMessage says the access, who got in, who was invited, and who changes it next", () => {
  const msg = createdMessage("Cake", "cake", "cake.pages.example", {
    access: "link",
    linkRole: "comment",
    indexing: false,
    invited: [
      { email: "anna@mail.com", role: "edit", how: "member" },
      { email: "nobody@mail.com", role: "view", how: "invite" },
    ],
    mail: true,
  });
  expect(msg).toContain("Who opens the site: anyone with the link");
  expect(msg).toContain("who can comment");
  // Indexing is only a question once the address opens by link.
  expect(msg).toContain("Search engines do not index the project address.");
  expect(msg).toContain("anna@mail.com now can edit.");
  // An email without an account is not swallowed: the owner asked for that person, and
  // the invitation carries the role until they sign in.
  expect(msg).toContain("nobody@mail.com has no account here yet");
  expect(msg).toContain("(can view) starts when they first sign in");
  // And the answer to "now change it for me": every part is a setting
  // from here on, with tools of its own.
  expect(msg).toContain("set_project_access");
  expect(msg).toContain("share_project");
  expect(msg).toContain("change_role");
});

test("createdMessage says the general access covers every address, the site's included", () => {
  // The failure this rules out: an agent reads "versions open only for the owner" and
  // tells the owner the live site is public, or the other way round. Here
  // the general access is the project's, so the line speaks of every address at once.
  const closed = createdMessage("Cake", "cake", "cake.pages.example", {
    access: "invited",
    linkRole: "view",
    indexing: false,
    invited: [],
    mail: true,
  });
  expect(closed).toContain("every address of the project, versions and the draft included");
  const open = createdMessage("Cake", "cake", "cake.pages.example", {
    access: "link",
    linkRole: "view",
    indexing: true,
    invited: [],
    mail: true,
  });
  expect(open).toContain("the project address opens for whoever holds it");
  expect(open).toContain("Version and draft addresses still open only for the owner");
  expect(open).toContain("Search engines may index the project address.");
});

test("publishedReviewNote hands over the project address as the place for remarks", () => {
  // Publishing does not retire the review surface: remarks are marked on the project
  // address, which stays the same after every publish, and the numbered call is the
  // one that reads them.
  const note = publishedReviewNote(3);
  expect(note).toContain("Give the owner the project address");
  expect(note).toContain("stays the same after every publish");
  expect(note).toContain("list_version_comments 3");
  // The CLI publishes a package whose number the server may not report back.
  expect(publishedReviewNote(null)).toContain("list_version_comments.");
});

test("createdMessage on invited-only access says so without naming anybody", () => {
  const msg = createdMessage("Cake", "cake", "cake.pages.example", {
    access: "invited",
    linkRole: "view",
    indexing: false,
    invited: [],
    mail: true,
  });
  expect(msg).toContain("opens only for the owner and the people invited, signed in");
  // Indexing means nothing for a project nobody outside reaches, so it is not mentioned.
  expect(msg).not.toContain("Search engines");
  expect(msg).not.toContain(" now can ");
});

test("renamedMessage says the label moved and the address did not", () => {
  const msg = renamedMessage("Pâtisserie on Main Street", "maria", "maria.pages.example");
  expect(msg).toContain('"Pâtisserie on Main Street"');
  expect(msg).toContain("still maria");
  expect(msg).toContain("maria.pages.example");
});

test("noSuchProjectMessage names the address and rules the name out", () => {
  const msg = noSuchProjectMessage("Pâtisserie Maria");
  expect(msg).toContain('"Pâtisserie Maria"');
  expect(msg).toContain("not by their name");
});

// --- createProject client -----------------------------------------------------

// --- renameProject client -----------------------------------------------------

// --- formatStats ---------------------------------------------------

/** Build `count` gap-filled daily points from `start` (YYYY-MM-DD), each with `visitors`. */
function seriesFrom(start: string, count: number, visitors: number): StatsData["points"] {
  const points: StatsData["points"] = [];
  const d = new Date(`${start}T00:00:00Z`);
  for (let i = 0; i < count; i++) {
    points.push({ date: d.toISOString().slice(0, 10), visitors });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return points;
}

test("formatStats renders a week by day with the period total", () => {
  const text = formatStats("cake-shop", "week", {
    points: seriesFrom("2026-06-01", 7, 10),
    total: 70,
    hasPublication: true,
  });
  expect(text).toContain("Visitors of cake-shop — last 7 days: 70");
  expect(text).toContain("By day:");
  expect(text).toContain("- 2026-06-01: 10");
  expect(text).toContain("- 2026-06-07: 10");
  expect(text).not.toContain("…"); // single days, no ranges
  expect(text.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(7);
});

test("formatStats groups a month into 7-day weeks", () => {
  const text = formatStats("cake-shop", "month", {
    points: seriesFrom("2026-06-01", 30, 1),
    total: 30,
    hasPublication: true,
  });
  expect(text).toContain("Visitors of cake-shop — last 30 days: 30");
  expect(text).toContain("By week:");
  const buckets = text.split("\n").filter((l) => l.startsWith("- "));
  expect(buckets).toHaveLength(5); // 7+7+7+7+2
  expect(buckets[0]).toBe("- 2026-06-01…2026-06-07: 7");
  expect(buckets[4]).toBe("- 2026-06-29…2026-06-30: 2");
});

test("formatStats groups a quarter into 30-day months", () => {
  const text = formatStats("cake-shop", "quarter", {
    points: seriesFrom("2026-04-01", 90, 2),
    total: 180,
    hasPublication: true,
  });
  expect(text).toContain("last 3 months: 180");
  expect(text).toContain("By month:");
  const buckets = text.split("\n").filter((l) => l.startsWith("- "));
  expect(buckets).toHaveLength(3);
  expect(buckets[0]).toBe("- 2026-04-01…2026-04-30: 60");
});

test("formatStats explains the not-published and no-visits empty states", () => {
  expect(formatStats("cake-shop", "quarter", { points: [], total: 0, hasPublication: false })).toContain(
    "has not been published yet",
  );
  const noVisits = formatStats("cake-shop", "week", {
    points: seriesFrom("2026-06-01", 7, 0),
    total: 0,
    hasPublication: true,
  });
  expect(noVisits).toContain("No visitors recorded for cake-shop in the last 7 days");
  expect(noVisits).not.toContain("By day");
});

// --- getStats client ----------------------------------------------------------
