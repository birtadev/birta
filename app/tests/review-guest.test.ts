// The person reviewing a project without an account: the
// nickname they are issued on the project, what keeps two of them apart, and what
// their remarks look like to everyone who reads the project afterwards.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { setTestDb } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {
  createProject,
  type VersionRow,
} from "@/lib/projects/repo";
import { ensureGuest as issueGuest, findGuest } from "@/lib/review/guests";
import { guestNickname } from "@/lib/review/nicknames";
import { listThreads } from "@/lib/review/repo";
import { addMessage, createThread, type WriteScope } from "@/lib/review/writes";

import { makeEnvHelpers } from "./helpers/env";
import { account, guest } from "./helpers/review";
import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";
import { recordVersion } from "./helpers/versions";

const ENV = {
  SITE_BASE_DOMAIN: "pages.example",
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
  // Small on purpose: the ceiling itself is what one test below has to reach.
  REVIEW_MAX_GUESTS_PER_PROJECT: "40",
  PROJECT_PASSWORD_MAX_FAILURES: "10",
  PROJECT_PASSWORD_PAUSE_SECONDS: "900",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(ENV));

let db: TestDb;
let saved: Map<string, string | undefined>;
let version: VersionRow;
let other: VersionRow;
// A second project of the same owner: a guest identity is the project's,
// so this is where "a stranger elsewhere" is.
let elsewhere: string;

beforeEach(async () => {
  saved = applyEnv(ENV);
  db = await makeTestDb();
  setTestDb(db);
  await seedUser(db, "owner", "owner@example.com");
  const project = await createProject("owner", { name: "Cake", slug: "cake" });
  version = await recordVersion(project.id, "first", "", "owner", 1024);
  other = await recordVersion(project.id, "second", "", "owner", 1024);
  elsewhere = (await createProject("owner", { name: "Bread", slug: "bread" })).id;
});

afterEach(async () => {
  setTestDb(undefined);
  await closeTestDb(db);
  restoreEnv(saved);
});

describe("the nickname", () => {
  test("is two capitalized words", () => {
    expect(guestNickname("en")).toMatch(/^[A-Z]\S* [A-Z]\S*$/);
  });

  test("carries a number once the plain pairs have been exhausted", () => {
    // The first attempts are a bare pair; from the eleventh a number is appended, so
    // a run of collisions terminates instead of retrying the same small space.
    expect(guestNickname("en", 1).split(" ")).toHaveLength(2);
    expect(guestNickname("en", 12).split(" ")).toHaveLength(3);
  });
});

/** Where a write on this version lands. */
function scope(on: VersionRow): WriteScope {
  return { projectId: on.projectId, publicationId: on.id, version: on.version };
}

/** The project's threads as they read on the first version. */
async function threads(): ReturnType<typeof listThreads> {
  return listThreads(version.projectId, version.id);
}

/** Issue a name, failing the test rather than the types when the ceiling is not the point. */
async function ensureGuest(
  projectId: string,
  guestId: string,
  locale: "en",
): Promise<{ id: string; nickname: string }> {
  const issued = await issueGuest(projectId, guestId, locale);
  if (issued === null) throw new Error("no nickname was issued");
  return issued;
}

describe("issuing one", () => {
  test("the same id on the same project keeps the same name", async () => {
    const first = await ensureGuest(version.projectId, "g-1", "en");
    const again = await ensureGuest(version.projectId, "g-1", "en");
    expect(again).toEqual(first);
    // A second call must not write a second row, or "the same nickname on return"
    // would depend on which one was read.
    const rows = await db.select().from(schema.reviewGuest);
    expect(rows).toHaveLength(1);
  });

  test("an id is scoped to its project, so the same browser is a stranger elsewhere", async () => {
    const here = await ensureGuest(version.projectId, "g-1", "en");
    expect(await findGuest(elsewhere, "g-1")).toBeNull();
    // The cookie is host-scoped, so this is what actually happens on another project:
    // a new id, and a name of its own.
    const there = await ensureGuest(elsewhere, "g-2", "en");
    expect(there.id).not.toBe(here.id);
  });

  test("two guests of one project never share a name", async () => {
    // Not a lookup-then-write: two people opening the same link in the same second
    // would both read "free". The unique index decides, and the allocator retries.
    const names = new Set<string>();
    for (let i = 0; i < 40; i++) {
      names.add((await ensureGuest(version.projectId, `g-${i}`, "en")).nickname.toLowerCase());
    }
    expect(names.size).toBe(40);
  });

  test("a project stops issuing names once it has issued as many as it may", async () => {
    // The row is written for an unauthenticated reader, so something has to bound the
    // table where no client address can be keyed on. Refusing is graceful — null, not
    // a throw — and the reader still gets the page.
    for (let i = 0; i < 40; i++) await ensureGuest(version.projectId, `g-${i}`, "en");
    expect(await issueGuest(version.projectId, "g-40", "en")).toBeNull();
    // The ceiling is the project's own; another project is free.
    expect(await issueGuest(elsewhere, "e-40", "en")).not.toBeNull();
  });

  test("a name a message still signs with is not issued again", async () => {
    const who = await ensureGuest(version.projectId, "g-1", "en");
    await createThread(scope(version), guest("g-1"), {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "Can I call?",
    });
    // The identity goes — as every guest row did when guests were tied to a project — while
    // the signature on the message stays and still counts as taken in the project.
    await db.delete(schema.reviewGuest).where(eq(schema.reviewGuest.id, "g-1"));
    for (let i = 0; i < 30; i++) {
      expect((await ensureGuest(version.projectId, `n-${i}`, "en")).nickname).not.toBe(who.nickname);
    }
  });
});

describe("a remark a guest left", () => {
  test("is signed with the nickname and marked as a guest's", async () => {
    const who = await ensureGuest(version.projectId, "g-1", "en");
    await createThread(scope(version), guest("g-1"), {
      page: "/",
      selector: "html > body > h1",
      label: "h1 · «Ceramics»",
      body: "A phone number here",
    });
    const [thread] = await threads();
    const message = thread?.messages[0];
    expect(message?.author).toBe(who.nickname);
    expect(message?.guest).toBe(true);
  });

  test("reads beside an account's in one thread, each signed its own way", async () => {
    await ensureGuest(version.projectId, "g-1", "en");
    const thread = await createThread(scope(version), account("owner"), {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "Shorten the headline",
    });
    await addMessage(scope(version), thread.id, guest("g-1"), "And a phone number");
    const [read] = await threads();
    expect(read?.messages.map((m) => m.guest)).toEqual([false, true]);
    // The account is signed by its own name, resolved at read time as it always was.
    expect(read?.messages[0]?.author).toBe("owner");
  });

  test("keeps its nickname after the guest's row is the only thing naming them", async () => {
    const who = await ensureGuest(version.projectId, "g-1", "en");
    await createThread(scope(version), guest("g-1"), {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "Looks good",
    });
    // Renaming an account re-signs its remarks; a guest's name is fixed when it is
    // issued, which is what lets a guest sign in later without their old remarks
    // changing hands.
    await db
      .update(schema.user)
      .set({ name: "Somebody Else" })
      .where(eq(schema.user.id, "owner"));
    const [thread] = await threads();
    expect(thread?.messages[0]?.author).toBe(who.nickname);
  });

  test("outlives the version it was written on, and its identity, signed as it was", async () => {
    const who = await ensureGuest(version.projectId, "g-1", "en");
    await createThread(scope(version), guest("g-1"), {
      page: "/",
      selector: "h1",
      label: "h1",
      body: "Looks good",
    });
    await db.delete(schema.publication).where(eq(schema.publication.id, version.id));
    // The identity is the project's, so a version going leaves it standing.
    expect(await db.select().from(schema.reviewGuest)).toHaveLength(1);
    // Even with the identity gone the message keeps its signature.
    await db.delete(schema.reviewGuest);
    const [thread] = await listThreads(other.projectId, other.id);
    expect(thread?.messages[0]).toMatchObject({ author: who.nickname, guest: true });
  });
});
