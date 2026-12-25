// Getting onto a version address: the panel gate, the
// one-time grant it mints, and what the version host does with a browser that has
// neither.
//
// A version's address opens for the project's members only, whatever the project's
// general access, so the interesting cases are the ones that must NOT
// work: a stranger, a replayed grant, a forged one, and a sub-resource that would be
// silently replaced by a redirect.

import { createHmac, hkdfSync } from "node:crypto";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { createProject, type Project, type VersionRow } from "@/lib/projects/repo";
import { versionAddressLabel } from "@/lib/projects/version-address";
import {
  issueGrant,
  issueSessionCookie,
  redeemGrant,
  REVIEW_COOKIE,
  reviewViewerClaim,
  reviewViewerId,
  versionScope,
  type AccessScope,
} from "@/lib/review/access";
import { safeVersionPath, siteAccessPath, siteGrantUrl, siteReturnTo } from "@/lib/review/gate";
import { setGeneralAccess } from "@/lib/visibility/general-access";

import { closeTestDb, makeTestDb, seedSession, seedUser, type TestDb } from "./helpers/test-db";
import { makeEnvHelpers } from "./helpers/env";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "0123456789abcdef0123456789abcdef",
  APP_ENV: "development",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "3",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "3",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "86400",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "3600",
  REVIEW_COMMENT_MAX_LENGTH: "2000",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "Birta Ltd",
  COMPANY_CONTACT_EMAIL: "hello@example.com",
  COMPANY_ABUSE_EMAIL: "abuse@example.com",
  REVIEW_MAX_COMMENTS_PER_PROJECT: "200",
  REVIEW_SESSION_TTL_SECONDS: "43200",
  REVIEW_GRANT_TTL_SECONDS: "60",
  REVIEW_HANDOFF_TTL_SECONDS: "15",
  REVIEW_HANDSHAKE_RETRY_SECONDS: "60",
  REVIEW_GUEST_TTL_SECONDS: "31536000",
  REVIEW_GUEST_WINDOW_SECONDS: "60",
  REVIEW_GUEST_MAX: "10",
  REVIEW_MAX_GUESTS_PER_PROJECT: "1000",
  PROJECT_PASSWORD_MAX_FAILURES: "10",
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
  S3_ENDPOINT: "http://minio:9000",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  LOG_LEVEL: "error",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

/**
 * Sign a payload exactly the way the app does, so a test can put one of its own
 * fields out of range without the signature check answering first.
 */
function forge(kind: "grant" | "session", payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const key = Buffer.from(hkdfSync("sha256", ENV.BETTER_AUTH_SECRET, "birta.review", kind, 32));
  return `${encoded}.${createHmac("sha256", key).update(encoded).digest("base64url")}`;
}

let db: TestDb;
let saved: Map<string, string | undefined>;
let project: Project;
let version: VersionRow;
// The version's scope: what every carrier for its address is signed for.
let scope: AccessScope;
// The label that version is served on, its full host, and a label of the
// same shape that names no version at all.
let address: string;
let host: string;
const NOWHERE = versionAddressLabel("11111111-2222-3333-4444-555555555555");
const NOWHERE_HOST = `${NOWHERE}.pages.example`;
// A scope no carrier of this file was minted for.
const ELSEWHERE = versionScope("99999999-8888-7777-6666-555555555555");

/** Stand in for the panel session; the gate accepts nothing else. */
function mockSession(userId: string | null): void {
  mock.module("@/lib/auth", () => ({
    getAuth: () => ({
      api: {
        getSession: () =>
          Promise.resolve(
            userId
              ? { user: { id: userId, email: "u@x.com" }, session: { id: `${userId}-session` } }
              : null,
          ),
      },
    }),
  }));
}

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  await seedUser(db, "stranger", "stranger@example.com");
  await seedSession(db, "owner-session", "owner");
  await seedSession(db, "stranger-session", "stranger");
  // Invited only, said rather than taken from the default: the version answers the
  // same either way, and one test below opens the project by link to show it.
  project = await createProject("owner", { name: "Cake", slug: "cake", generalAccess: "invited" });
  version = await recordVersion(project.id, null, "", "owner", 1024);
  scope = versionScope(version.token);
  address = versionAddressLabel(version.token);
  host = `${address}.pages.example`;
  mockSession("owner");
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
  mock.module("@/lib/auth", () => ({}));
});

function ctx<T extends Record<string, unknown>>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

describe("safe paths", () => {
  test("only a local path survives the round trip", () => {
    expect(safeVersionPath("/about/?x=1")).toBe("/about/?x=1");
    expect(safeVersionPath("//evil.example/")).toBe("/");
    expect(safeVersionPath("https://evil.example/")).toBe("/");
    expect(safeVersionPath(undefined)).toBe("/");
  });

  test("the index.html the edge adds does not come back with the browser", () => {
    // The edge rewrites "/" to "/index.html" on the way in, so that is what the
    // route sees; sending it back would change the address bar and split a page's
    // remarks in two, since the widget stores the path the browser shows.
    expect(safeVersionPath("/index.html")).toBe("/");
    expect(safeVersionPath("/pricing/index.html")).toBe("/pricing/");
    expect(safeVersionPath("/index.html?x=1")).toBe("/?x=1");
    // A page genuinely named that way further along is left alone.
    expect(safeVersionPath("/docs/index.html.bak")).toBe("/docs/index.html.bak");
  });

  test("login only returns to the gate, and only for a well-formed host", () => {
    const good = siteAccessPath(host, "/pricing/");
    expect(siteReturnTo(good)).toBe(good);
    expect(siteReturnTo("/")).toBeNull();
    expect(siteReturnTo("/api/site-access/not%20a%20host")).toBeNull();
    // A crafted destination is dropped, not carried through the sign-in.
    expect(siteReturnTo(`/api/site-access/${host}?next=https://evil.example`)).toBe(
      siteAccessPath(host, "/"),
    );
  });
});

describe("grants", () => {
  test("a grant opens once, for its own version", async () => {
    const grant = issueGrant(scope, "owner", "owner-session");
    expect(await redeemGrant(grant, ELSEWHERE)).toBeNull();
    expect(await redeemGrant(grant, scope)).toEqual({
      userId: "owner",
      sessionId: "owner-session",
    });
    // Spent, and spent in the database rather than in this process: a second machine
    // handed the same URL cannot accept it either.
    expect(await redeemGrant(grant, scope)).toBeNull();
  });

  test("a tampered grant is refused", async () => {
    const grant = issueGrant(scope, "owner", "owner-session");
    const [payload] = grant.split(".");
    expect(await redeemGrant(`${payload}.deadbeef`, scope)).toBeNull();
    expect(await redeemGrant("nonsense", scope)).toBeNull();
  });

  test("an expired grant is refused even though its signature is genuine", async () => {
    // The signature has to be real, or this passes on the signature check and never
    // reaches the clock. Proven by the pair: same forging, two expiries.
    const live = forge("grant", { t: scope, u: "owner", e: Date.now() + 60_000, n: "fresh.owner-session" });
    expect(await redeemGrant(live, scope)).toEqual({
      userId: "owner",
      sessionId: "owner-session",
    });

    // What a stale link in a chat window produces; the clock is all that stands in
    // front of it.
    const stale = forge("grant", { t: scope, u: "owner", e: Date.now() - 1000, n: "stale.owner-session" });
    expect(await redeemGrant(stale, scope)).toBeNull();
  });

  test("the grant URL points at the version's own host", () => {
    const url = siteGrantUrl(host, "g", "/pricing/");
    expect(url.startsWith(`https://${host}/_review/grant?`)).toBe(true);
    expect(new URL(url).searchParams.get("next")).toBe("/pricing/");
  });

  test("the cookie names the owner only for the version it was set on", async () => {
    const cookie = issueSessionCookie(scope, "owner", "owner-session");
    expect(cookie.startsWith(`${REVIEW_COOKIE}=`)).toBe(true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    // __Host- forbids a Domain attribute; that is what keeps a sibling host out.
    expect(cookie).not.toContain("Domain=");

    const value = cookie.slice(cookie.indexOf("=") + 1, cookie.indexOf(";"));
    const req = new Request("https://x.pages.example/", { headers: { cookie: `${REVIEW_COOKIE}=${value}` } });
    expect(await reviewViewerId(req, scope)).toBe("owner");
    expect(await reviewViewerId(req, ELSEWHERE)).toBeNull();
  });

  test("an expired cookie is refused, signature and live session notwithstanding", async () => {
    const value = forge("session", {
      t: scope,
      u: "owner",
      e: Date.now() - 1000,
      s: "owner-session",
    });
    const req = new Request("https://x.pages.example/", {
      headers: { cookie: `${REVIEW_COOKIE}=${value}` },
    });
    // The panel session behind it is alive — only the cookie's own clock has run out,
    // which is what keeps a browser from holding a version open indefinitely.
    expect(await reviewViewerId(req, scope)).toBeNull();
    expect(reviewViewerClaim(req, scope)).toBeNull();
  });

  test("the cookie dies with the panel session it was minted from", async () => {
    const cookie = issueSessionCookie(scope, "owner", "owner-session");
    const value = cookie.slice(cookie.indexOf("=") + 1, cookie.indexOf(";"));
    const req = new Request("https://x.pages.example/", {
      headers: { cookie: `${REVIEW_COOKIE}=${value}` },
    });
    expect(await reviewViewerId(req, scope)).toBe("owner");

    // Signing out of Birta removes the session row; the version address closes with
    // it instead of staying open for the cookie's whole life.
    const schema = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.session).where(eq(schema.session.id, "owner-session"));
    expect(await reviewViewerId(req, scope)).toBeNull();
  });
});

/** Ask the panel gate about a host, as the browser does after a bounce. */
async function askGate(on: string, next = "/"): Promise<Response> {
  const gate = await import("@/app/api/site-access/[host]/route");
  return gate.GET(
    new Request(`https://instance.example${siteAccessPath(on, next)}`),
    ctx({ host: encodeURIComponent(on) }),
  );
}

describe("the panel gate", () => {
  test("a browser that cannot keep the cookie is stopped, but a second tab is not", async () => {
    const site = await import("@/app/api/preview/[address]/[...path]/route");

    /** One trip through the gate; returns the grant it handed out, if it did. */
    async function handshake(): Promise<string | null> {
      const asked = await askGate(host);
      if (asked.status !== 302) return null;
      const grant = new URL(asked.headers.get("location") ?? "").searchParams.get("g") ?? "";
      await site.GET(
        new Request(`https://${host}/_review/grant?g=${encodeURIComponent(grant)}&next=/`, {
          headers: { host },
        }),
        ctx({ address, path: ["_review", "grant"] }),
      );
      return grant;
    }

    // One spend and a return visit is what two tabs opened at once look like, so the
    // second one is still served.
    expect(await handshake()).not.toBeNull();
    expect(await handshake()).not.toBeNull();

    // Two whole handshakes completed and thrown away: this browser is not keeping the
    // cookie, and another grant would only send it round once more.
    expect(await handshake()).toBeNull();
    const refused = await askGate(host);
    // And it is told what is actually wrong: this owner does reach the version.
    expect(refused.status).toBe(409);
    expect(await refused.text()).toContain("not keeping the sign-in");
  });

  test("a signed-out browser is sent to sign in and back to the same page", async () => {
    mockSession(null);
    const res = await askGate(host, "/pricing/");
    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith("/login?returnTo=")).toBe(true);
    const returnTo = decodeURIComponent(location.split("returnTo=")[1] ?? "");
    expect(returnTo).toBe(siteAccessPath(host, "/pricing/"));
  });

  test("the owner is handed a grant for the version host", async () => {
    const res = await askGate(host, "/pricing/");
    expect(res.status).toBe(302);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith(`https://${host}/_review/grant?`)).toBe(true);
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const grant = new URL(location).searchParams.get("g") ?? "";
    expect(await redeemGrant(grant, scope)).toEqual({
      userId: "owner",
      sessionId: "owner-session",
    });
  });

  test("a host that names nothing answers nothing here, whatever its shape", async () => {
    const nowhere = await askGate(NOWHERE_HOST);
    expect(nowhere.status).toBe(404);
    // Not a host at all, a version address of an older shape, and a
    // label shaped like a version that was never one — all the same answer.
    for (const bad of [
      "../secrets",
      "",
      "%2e%2e",
      `cake-v${version.version}--zzzzzzzzzzzzzzzzzzzzzzzzzz.pages.example`,
      NOWHERE_HOST,
    ]) {
      const res = await askGate(bad);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe(await nowhere.clone().text());
    }
  });

  test("a signed-in stranger is sent to ask for access, not handed a grant", async () => {
    mockSession("stranger");
    const res = await askGate(host);
    // The request screen says only that something is here (Constraints).
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/access/${encodeURIComponent(host)}`);
  });

  test("a project open by link still opens its versions to members only", async () => {
    await setGeneralAccess(project, { generalAccess: "link", linkRole: "comment" });

    // Signed in, not a member: the role by link does not reach a version.
    mockSession("stranger");
    const stranger = await askGate(host);
    expect(stranger.headers.get("location")).toBe(`/access/${encodeURIComponent(host)}`);

    // Signed out: sign-in, never the guest handoff the project's own address gives.
    mockSession(null);
    const signedOut = await askGate(host);
    expect(signedOut.headers.get("location")?.startsWith("/login?returnTo=")).toBe(true);
  });
});

describe("the version host", () => {
  /** A request as the browser makes it on the version's own address. */
  function versionRequest(path: string, init: RequestInit = {}): Request {
    return new Request(`https://${host}${path}`, {
      ...init,
      headers: { host, ...(init.headers ?? {}) },
    });
  }

  test("opening a page without the cookie goes through the panel", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const res = await GET(
      versionRequest("/pricing/index.html", { headers: { "sec-fetch-mode": "navigate" } }),
      ctx({ address, path: ["pricing", "index.html"] }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`https://instance.example${siteAccessPath(host, "/pricing/")}`);
  });

  test("a signed-out caller learns no more than that a live version is there", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    /** The same request, once against the real version and once against nothing. */
    async function answers(path: string[], headers: Record<string, string>): Promise<Response[]> {
      const ask = async (label: string): Promise<Response> =>
        GET(
          new Request(`https://${label}.pages.example/${path.join("/")}`, {
            headers: { host: `${label}.pages.example`, ...headers },
          }),
          ctx({ address: label, path }),
        );
      return [await ask(address), await ask(NOWHERE)];
    }

    // A page navigation: the live one bounces to the panel, which decides between
    // sign-in and the access request; an address that never named anything answers
    // "nothing here" at once (the screens are allowed to say that
    // something is here).
    const [livePage, deadPage] = await answers(["index.html"], { "sec-fetch-mode": "navigate" });
    expect(livePage?.status).toBe(302);
    expect(deadPage?.status).toBe(404);

    // An asset: both nothing.
    const [liveAsset, deadAsset] = await answers(["style.css"], { "sec-fetch-mode": "no-cors" });
    expect(liveAsset?.status).toBe(404);
    expect(deadAsset?.status).toBe(404);

    // And the widget's own surface: both the same refusal.
    const [liveState, deadState] = await answers(["_review", "state"], {});
    expect(liveState?.status).toBe(401);
    expect(deadState?.status).toBe(401);
  });

  test("an address of an older version shape answers nothing here", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const legacy = `cake-v${version.version}--zzzzzzzzzzzzzzzzzzzzzzzzzz`;
    const res = await GET(
      new Request(`https://${legacy}.pages.example/index.html`, {
        headers: { host: `${legacy}.pages.example`, "sec-fetch-mode": "navigate" },
      }),
      ctx({ address: legacy, path: ["index.html"] }),
    );
    // No redirect to the new address either.
    expect(res.status).toBe(404);
  });

  test("a sub-resource without the cookie is not redirected", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const res = await GET(
      versionRequest("/style.css", { headers: { "sec-fetch-mode": "no-cors" } }),
      ctx({ address, path: ["style.css"] }),
    );
    expect(res.status).toBe(404);
  });

  test("a grant sets the cookie and lands on the page that was asked for", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const grant = issueGrant(scope, "owner", "owner-session");
    const res = await GET(
      versionRequest(`/_review/grant?g=${encodeURIComponent(grant)}&next=/pricing/`),
      ctx({ address, path: ["_review", "grant"] }),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/pricing/");
    expect(res.headers.get("set-cookie") ?? "").toContain(REVIEW_COOKIE);
  });

  test("the grant is only spendable by the redirect that carries it", async () => {
    const { POST } = await import("@/app/api/preview/[address]/[...path]/route");
    const grant = issueGrant(scope, "owner", "owner-session");
    const posted = await POST(
      versionRequest(`/_review/grant?g=${encodeURIComponent(grant)}&next=/`, { method: "POST" }),
      ctx({ address, path: ["_review", "grant"] }),
    );
    expect(posted.status).not.toBe(302);
    // And the grant is still unspent, so the owner's own handshake still works.
    expect(await redeemGrant(grant, scope)).toEqual({
      userId: "owner",
      sessionId: "owner-session",
    });
  });

  test("a grant reached twice recovers rather than accusing the owner", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const grant = issueGrant(scope, "owner", "owner-session");
    const url = `/_review/grant?g=${encodeURIComponent(grant)}&next=/pricing/`;
    const first = await GET(versionRequest(url), ctx({ address, path: ["_review", "grant"] }));
    expect(first.status).toBe(302);

    // A grant URL is an ordinary history entry — Back, a reload, a prefetcher. Without
    // the cookie the browser is sent to the panel for a fresh one; the gate itself is
    // what bounds the round trips.
    const replay = await GET(versionRequest(url), ctx({ address, path: ["_review", "grant"] }));
    expect(replay.status).toBe(302);
    expect(replay.headers.get("location")).toBe(`https://instance.example${siteAccessPath(host, "/pricing/")}`);

    // With the cookie already in hand, there is nothing to fetch — carry on inward.
    const cookie = issueSessionCookie(scope, "owner", "owner-session");
    const carried = await GET(
      versionRequest(url, { headers: { cookie: cookie.slice(0, cookie.indexOf(";")) } }),
      ctx({ address, path: ["_review", "grant"] }),
    );
    expect(carried.status).toBe(302);
    expect(carried.headers.get("location")).toBe("/pricing/");
  });

  test("someone else's cookie opens nothing: the page goes back through the panel", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const cookie = issueSessionCookie(scope, "stranger", "stranger-session");
    const value = cookie.slice(0, cookie.indexOf(";"));
    const page = await GET(
      versionRequest("/index.html", { headers: { cookie: value, "sec-fetch-mode": "navigate" } }),
      ctx({ address, path: ["index.html"] }),
    );
    // The panel is what tells a stranger to ask for access.
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(`https://instance.example${siteAccessPath(host, "/")}`);
    // And the widget's surface refuses it outright.
    const state = await GET(
      versionRequest("/_review/state", { headers: { cookie: value } }),
      ctx({ address, path: ["_review", "state"] }),
    );
    expect(state.status).toBe(401);
  });

  test("the host guard still stands: the panel origin serves nothing", async () => {
    const { GET } = await import("@/app/api/preview/[address]/[...path]/route");
    const res = await GET(
      new Request("https://instance.example/api/preview/x/index.html", { headers: { host: "instance.example" } }),
      ctx({ address, path: ["index.html"] }),
    );
    expect(res.status).toBe(404);
  });
});
