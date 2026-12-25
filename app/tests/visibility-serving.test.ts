// Who a project's own address opens for: the one access
// decision in front of the site, seen from the browser — through the site route and
// the panel gate it bounces through — rather than through the pure table alone.
//
// Version addresses and the special addresses are in visibility-versions.test.ts; the
// grant handshake itself is in review-access.test.ts.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { createProject, setActivePublication, type Project } from "@/lib/projects/repo";
import {
  issueGuestCookie,
  issueSessionCookie,
  projectScope,
  REVIEW_PREFIX,
} from "@/lib/review/access";
import { GUEST_HANDOFF_PARAM, siteAccessPath } from "@/lib/review/gate";
import { withinGuestMintBudget } from "@/lib/review/reader";
import { currentPrefix } from "@/lib/s3";
import { issuePasswordCookie, setProjectPassword } from "@/lib/visibility/password";

import { makeEnvHelpers } from "./helpers/env";
import { memS3, newStore, restoreS3, type MemStore } from "./helpers/mem-s3";
import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const SLUG = "cake";
const HOST = `${SLUG}.pages.example`;
const BROWSER = "Mozilla/5.0 (Macintosh) Safari/605.1.15";
const CRAWLER = "Googlebot/2.1 (+http://www.google.com/bot.html)";
// Small on purpose: the limit is configuration, and the test proves it is honoured.
const MAX_FAILURES = 3;

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta OÜ",
  COMPANY_CONTACT_EMAIL: "hi@birta.test",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  ANALYTICS_SALT: "test-salt-at-least-thirty-two-chars-long",
  ANALYTICS_TIMEZONE: "UTC",
  LOG_LEVEL: "error",
  REVIEW_COMMENT_MAX_LENGTH: "2000",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "200",
  REVIEW_SESSION_TTL_SECONDS: "43200",
  REVIEW_GRANT_TTL_SECONDS: "60",
  REVIEW_HANDOFF_TTL_SECONDS: "15",
  REVIEW_HANDSHAKE_RETRY_SECONDS: "60",
  REVIEW_GUEST_TTL_SECONDS: "31536000",
  REVIEW_GUEST_WINDOW_SECONDS: "60",
  REVIEW_GUEST_MAX: "10",
  REVIEW_MAX_GUESTS_PER_PROJECT: "1000",
  PROJECT_PASSWORD_MAX_FAILURES: String(MAX_FAILURES),
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let store: MemStore;

/** Stand in for the panel session the gate reads; null is a signed-out browser. */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(
            userId === null
              ? null
              : { user: { id: userId, email: `${userId}@example.com` }, session: { id: `${userId}-session` } },
          ),
      },
    }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  store = newStore();
  memS3(store);
  for (const id of ["owner", "member", "stranger"]) {
    await seedUser(db, id, `${id}@example.com`);
    await seedSession(db, `${id}-session`, id);
  }
  mockSession(null);
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreS3();
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

/** The access a test project is created with; anything left out takes the default. */
interface AccessSetting {
  generalAccess?: "invited" | "link";
  linkRole?: "view" | "comment";
  indexing?: boolean;
}

/** A published project with a page and a stylesheet, shaped by `access`. */
async function liveProject(access: AccessSetting): Promise<Project> {
  const created = await createProject("owner", { name: "Cake", slug: SLUG, ...access });
  const version = await recordVersion(created.id, null, "", "owner", 1024);
  await setActivePublication(created.id, version.id);
  const bucket = new Map<string, Uint8Array>();
  bucket.set(`${currentPrefix(SLUG)}index.html`, new TextEncoder().encode("<html><body><h1>Cakes</h1></body></html>"));
  bucket.set(`${currentPrefix(SLUG)}style.css`, new TextEncoder().encode("body{}"));
  store.buckets.set("sites", bucket);
  return { ...created, activePublicationId: version.id };
}

/** Make `userId` a member of the project with `role`. */
async function addMember(project: Project, userId: string, role: "edit" | "comment" | "view"): Promise<void> {
  await db.insert(schema.projectAccess).values({ id: `access-${userId}`, projectId: project.id, userId, role });
}

/** The `name=value` part of a Set-Cookie header, as the browser sends it back. */
function sent(setCookie: string | null): string {
  if (setCookie === null) throw new Error("expected a cookie to be set");
  return setCookie.slice(0, setCookie.indexOf(";"));
}

/** The cookie a member's browser carries on the project's address after the handshake. */
function memberCookie(project: Project, userId: string): string {
  return sent(issueSessionCookie(projectScope(project.id), userId, `${userId}-session`));
}

interface Ask {
  // A page navigation, as the browser marks one.
  nav?: boolean;
  ua?: string;
  cookies?: string[];
  query?: string;
  // The caller's address, as the edge names it.
  ip?: string;
}

/** One request on the project's address, as the edge rewrites it to the site route. */
async function site(path: string, ask: Ask = {}): Promise<Response> {
  const headers: Record<string, string> = { host: HOST, "user-agent": ask.ua ?? BROWSER };
  headers["sec-fetch-mode"] = ask.nav === false ? "no-cors" : "navigate";
  if (ask.cookies !== undefined) headers.cookie = ask.cookies.join("; ");
  if (ask.ip !== undefined) headers["x-forwarded-for"] = ask.ip;
  const { GET } = await import("../app/api/site/[project]/[...path]/route");
  return GET(new Request(`https://${HOST}/${path}${ask.query ?? ""}`, { headers }), {
    params: Promise.resolve({ project: SLUG, path: path.split("/") }),
  });
}

/** The panel gate, asked about this project's address by the browser it bounced. */
async function gate(next = "/"): Promise<Response> {
  const { GET } = await import("../app/api/site-access/[host]/route");
  return GET(new Request(`https://instance.example${siteAccessPath(HOST, next)}`), {
    params: Promise.resolve({ host: encodeURIComponent(HOST) }),
  });
}

/** Type a password into the project's password screen, from a browser at `ip`. */
async function typePassword(
  password: string,
  cookies: string[],
  ip = "203.0.113.7",
): Promise<Response> {
  const path = [REVIEW_PREFIX, "password"];
  const { POST } = await import("../app/api/site/[project]/[...path]/route");
  return POST(
    new Request(`https://${HOST}/${path.join("/")}`, {
      method: "POST",
      headers: {
        host: HOST,
        "user-agent": BROWSER,
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": ip,
        cookie: cookies.join("; "),
      },
      body: new URLSearchParams({ password, next: "/" }).toString(),
    }),
    { params: Promise.resolve({ project: SLUG, path }) },
  );
}

describe("no project behind the address", () => {
  test("an address that never had a project answers nothing here, not the empty-site page", async () => {
    const res = await site("index.html");
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toContain("Nothing here");
    expect(body).not.toContain("No site here yet");
  });
});

describe("only invited", () => {
  test("a stranger's page navigation goes through the panel, and an asset answers nothing", async () => {
    await liveProject({});
    // The default for a new project.
    const page = await site("index.html");
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(`https://instance.example${siteAccessPath(HOST, "/")}`);

    // A file is checked like a page (Constraints), and never cached for anyone else.
    const asset = await site("style.css", { nav: false });
    expect(asset.status).toBe(404);
    expect(await asset.text()).not.toContain("body{}");
    expect(asset.headers.get("cache-control")).toBe("private, no-store");
    expect(asset.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  test("the panel sends a signed-out browser to sign in, and a signed-in stranger to ask for access", async () => {
    await liveProject({ generalAccess: "invited" });
    // Sign-in, returning to the gate — never a guest handoff on an invited project.
    const signedOut = await gate("/menu/");
    expect(signedOut.headers.get("location")).toBe(
      `/login?returnTo=${encodeURIComponent(siteAccessPath(HOST, "/menu/"))}`,
    );
    // The access request screen.
    mockSession("stranger");
    const stranger = await gate();
    expect(stranger.headers.get("location")).toBe(`/access/${encodeURIComponent(HOST)}`);
    // A member is handed a grant for the project's host.
    mockSession("owner");
    expect((await gate()).headers.get("location")?.startsWith(`https://${HOST}/_review/grant?`)).toBe(true);
  });

  test("a member reads the site with their own role, and no crawler gets in", async () => {
    const project = await liveProject({ generalAccess: "invited", indexing: true });
    await addMember(project, "member", "view");
    const page = await site("index.html", { cookies: [memberCookie(project, "member")] });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>Cakes</h1>");
    // Closed addresses never land in a shared cache or an index, whatever is stored.
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    // A crawler is only sent on to the sign-in like anyone else; the site stays out of reach.
    const crawler = await site("index.html", { ua: CRAWLER });
    expect(crawler.status).toBe(302);
    expect(await crawler.text()).not.toContain("Cakes");
  });
});

describe("anyone with the link", () => {
  test("a signed-out person comes back from the panel as a guest with the role by link", async () => {
    await liveProject({ generalAccess: "link", linkRole: "comment" });
    // The host cannot tell a stranger from a member, so the first page asks the panel.
    expect((await site("index.html")).status).toBe(302);
    const back = new URL((await gate()).headers.get("location") ?? "");
    expect(back.host).toBe(HOST);
    const handoff = back.searchParams.get(GUEST_HANDOFF_PARAM);
    expect(handoff).not.toBeNull();

    // The handoff is spent with a nickname cookie and a trip to the same page without
    // its mark, so it never stays in the address bar, menu or not.
    const landed = await site("index.html", { query: `${back.search}&q=1` });
    expect(landed.status).toBe(303);
    expect(landed.headers.get("location")).toBe("/?q=1");
    const cookie = landed.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("__Host-birta_review_guest=");

    const page = await site("index.html", { query: "?q=1", cookies: [sent(cookie)] });
    expect(page.status).toBe(200);
    // A guest who may comment gets the menu.
    expect(await page.text()).toContain('src="/_review/widget.js"');
  });

  test("a handoff that sets no cookie serves the page in place instead of looping", async () => {
    const project = await liveProject({ generalAccess: "link", linkRole: "comment" });
    const ip = "203.0.113.9";
    // The address has minted all the nicknames it may this minute.
    const probe = new Request(`https://${HOST}/`, { headers: { "x-forwarded-for": ip } });
    let minted = 0;
    while (await withinGuestMintBudget(probe, project.id)) minted += 1;
    expect(minted).toBe(10);
    const back = new URL((await gate()).headers.get("location") ?? "");
    const landed = await site("index.html", { query: back.search, ip });
    // A redirect without a cookie would come back without the mark and ask the panel again.
    expect(landed.status).toBe(200);
    expect(landed.headers.get("set-cookie")).toBeNull();
    expect(await landed.text()).toContain("<h1>Cakes</h1>");
  });

  test("a guest with the role to view reads the site as a visitor does, without the menu", async () => {
    const project = await liveProject({ generalAccess: "link", linkRole: "view" });
    const guest = sent(issueGuestCookie(projectScope(project.id)).cookie);
    const page = await site("index.html", { cookies: [guest] });
    expect(page.status).toBe(200);
    expect(await page.text()).not.toContain("/_review/widget.js");
  });

  test("a crawler and an asset are served without a trip through the panel", async () => {
    await liveProject({ generalAccess: "link", indexing: true });
    const crawler = await site("index.html", { ua: CRAWLER });
    expect(crawler.status).toBe(200);
    expect(await crawler.text()).toContain("<h1>Cakes</h1>");
    // Open to everyone holding the address: nobody's answer differs, so a shared
    // cache may keep the file.
    const asset = await site("style.css", { nav: false });
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe("public, max-age=300");
  });
});

describe("with a password", () => {
  /** A project behind a password, and a guest's browser on its address. */
  async function guarded(): Promise<{ project: Project; guest: string }> {
    const created = await liveProject({ generalAccess: "link", linkRole: "view" });
    const changed = await setProjectPassword(created, { on: true, password: "open-sesame" });
    if (changed === null || changed === "too_short") throw new Error("password not set");
    return { project: changed, guest: sent(issueGuestCookie(projectScope(created.id)).cookie) };
  }

  test("the screen stands in front of the site, and a file behind it is simply not there", async () => {
    const { guest } = await guarded();
    const screen = await site("index.html", { cookies: [guest] });
    expect(screen.status).toBe(401);
    const body = await screen.text();
    expect(body).toContain("This project is password protected");
    // Says only that a project is here (Constraints): none of the site.
    expect(body).not.toContain("Cakes");
    expect(screen.headers.get("cache-control")).toBe("private, no-store");
    expect(screen.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    expect((await site("style.css", { nav: false, cookies: [guest] })).status).toBe(404);
  });

  test("the right password opens the site with the role by link, and the browser remembers it", async () => {
    const { guest } = await guarded();
    const typed = await typePassword("open-sesame", [guest]);
    expect(typed.status).toBe(303);
    expect(typed.headers.get("location")).toBe("/");
    const remembered = sent(typed.headers.get("set-cookie"));

    const page = await site("index.html", { cookies: [guest, remembered] });
    expect(page.status).toBe(200);
    const body = await page.text();
    expect(body).toContain("<h1>Cakes</h1>");
    // A view-role guest has no menu.
    expect(body).not.toContain("/_review/widget.js");
  });

  test("a changed password is forgotten by every browser at once", async () => {
    const { project, guest } = await guarded();
    const remembered = sent(issuePasswordCookie(project));
    expect((await site("index.html", { cookies: [guest, remembered] })).status).toBe(200);
    await setProjectPassword(project, { on: true, password: "new-secret" });
    expect((await site("index.html", { cookies: [guest, remembered] })).status).toBe(401);
  });

  test("wrong guesses are counted per browser and pause it after the limit", async () => {
    const { project, guest } = await guarded();
    for (let i = 1; i < MAX_FAILURES; i++) {
      const wrong = await typePassword("nope", [guest]);
      expect(wrong.status).toBe(401);
      expect(await wrong.text()).toContain("Wrong password");
    }
    // The limit-th wrong one in a row closes input for the pause, and says how long.
    const last = await typePassword("nope", [guest]);
    expect(last.status).toBe(429);
    expect(await last.text()).toContain("Too many attempts. Try again in 15 min.");
    // Even the right password waits out the pause in this browser…
    expect((await typePassword("open-sesame", [guest])).status).toBe(429);
    // …and a fresh nickname or no cookie at all does not buy new guesses…
    const fresh = sent(issueGuestCookie(projectScope(project.id)).cookie);
    expect((await typePassword("open-sesame", [fresh])).status).toBe(429);
    expect((await typePassword("open-sesame", [])).status).toBe(429);
    // …while another browser is not held to it.
    expect((await typePassword("open-sesame", [guest], "198.51.100.9")).status).toBe(303);
  });

  test("each pause in a row is twice as long, and the right password starts over", async () => {
    const { guest } = await guarded();
    const exhaust = async (): Promise<string> => {
      let last = await typePassword("nope", [guest]);
      for (let i = 1; i < MAX_FAILURES; i++) last = await typePassword("nope", [guest]);
      expect(last.status).toBe(429);
      return last.text();
    };
    // The pause is served: its end is moved into the past, as time would.
    const serve = (): Promise<unknown> =>
      db.update(schema.passwordAttempt).set({ lockedUntil: new Date(Date.now() - 1000) });
    expect(await exhaust()).toContain("Try again in 15 min.");
    await serve();
    expect(await exhaust()).toContain("Try again in 30 min.");
    await serve();
    expect(await exhaust()).toContain("Try again in 60 min.");
    await serve();
    expect((await typePassword("open-sesame", [guest])).status).toBe(303);
    expect(await exhaust()).toContain("Try again in 15 min.");
    await serve();
    expect(await exhaust()).toContain("Try again in 30 min.");
    // A day away, and the next pause is the shortest again.
    await db
      .update(schema.passwordAttempt)
      .set({ lockedUntil: new Date(Date.now() - 1000), updatedAt: new Date(Date.now() - 2 * 86_400_000) });
    expect(await exhaust()).toContain("Try again in 15 min.");
  });

  test("a burst of guesses sent at once compares no more than the limit", async () => {
    const { guest } = await guarded();
    const burst = await Promise.all(
      Array.from({ length: MAX_FAILURES * 2 }, () => typePassword("nope", [guest])),
    );
    // Every guess past the limit is answered by the pause, never by a comparison.
    expect(burst.filter((r) => r.status === 401).length).toBeLessThan(MAX_FAILURES);
    expect((await typePassword("open-sesame", [guest])).status).toBe(429);
    // And the burst is one pause, not one for every guess that reached the limit.
    const [attempt] = await db.select().from(schema.passwordAttempt);
    expect(attempt?.pauses).toBe(1);
  });

  test("the right password resets the count", async () => {
    const { guest } = await guarded();
    for (let i = 1; i < MAX_FAILURES; i++) expect((await typePassword("nope", [guest])).status).toBe(401);
    expect((await typePassword("open-sesame", [guest])).status).toBe(303);
    for (let i = 1; i < MAX_FAILURES; i++) expect((await typePassword("nope", [guest])).status).toBe(401);
  });

  test("a member needs no password", async () => {
    const { project } = await guarded();
    await addMember(project, "member", "comment");
    const page = await site("index.html", { cookies: [memberCookie(project, "member")] });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('src="/_review/widget.js"');
  });
});

describe("indexing", () => {
  /** The X-Robots-Tag a crawler's page of the project's address comes back with. */
  async function robots(project: Project, cookies: string[] = []): Promise<string | null> {
    const res = await site("index.html", { ua: CRAWLER, cookies });
    expect(res.status).toBe(200);
    return res.headers.get("x-robots-tag");
  }

  test("only a project open by link, without a password and with indexing on, may be indexed", async () => {
    const project = await liveProject({ generalAccess: "link", indexing: true });
    expect(await robots(project)).toBeNull();

    // The stored setting off.
    await db.update(schema.project).set({ indexing: false });
    expect(await robots(project)).toBe("noindex, nofollow");

    // On again, but behind a password: never indexed, whatever is stored.
    await db.update(schema.project).set({ indexing: true });
    const changed = await setProjectPassword(project, { on: true, password: "open-sesame" });
    if (changed === null || changed === "too_short") throw new Error("password not set");
    expect(await robots(changed, [sent(issuePasswordCookie(changed))])).toBe("noindex, nofollow");

    // Password off again: the stored setting is back in force.
    await setProjectPassword(changed, { on: false });
    expect(await robots(changed)).toBeNull();
  });
});
