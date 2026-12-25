// A project's icon is exactly one emoji, defaulted when none is given,
// set at creation and changed on rename.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { setTestDb } from "@/lib/db";
import { checkProjectIcon, DEFAULT_PROJECT_ICON } from "@/lib/projects/name";

import { closeTestDb, makeTestDb, seedUser, type TestDb } from "./helpers/test-db";

describe("checkProjectIcon", () => {
  test("accepts a single emoji of any kind", () => {
    for (const icon of ["🌐", "🍰", "❤️", "👍🏽", "🇷🇺", "👩‍💻", "1️⃣"]) {
      expect(checkProjectIcon(icon).ok).toBe(true);
    }
  });

  test("refuses empty, text, several emoji and emoji with text", () => {
    for (const icon of ["", "a", "ab", "🍰🍰", "🍰a", "a🍰", " ", "12"]) {
      expect(checkProjectIcon(icon)).toEqual({ ok: false, reason: "icon_invalid" });
    }
  });
});

describe("the icon in the repository", () => {
  let db: TestDb;
  let savedDomain: string | undefined;

  beforeEach(async () => {
    db = await makeTestDb();
    savedDomain = process.env.SITE_BASE_DOMAIN;
    process.env.SITE_BASE_DOMAIN = "pages.example";
    setTestDb(db);
    await seedUser(db, "u1", "u1@example.com");
  });

  afterEach(async () => {
    setTestDb(undefined);
    await closeTestDb(db);
    if (savedDomain === undefined) delete process.env.SITE_BASE_DOMAIN;
    else process.env.SITE_BASE_DOMAIN = savedDomain;
  });

  test("a project created without an icon carries the default", async () => {
    const { createProject, listProjects } = await import("../lib/projects/repo");
    const created = await createProject("u1", { name: "Bakery", slug: "bakery" });
    expect(created.icon).toBe(DEFAULT_PROJECT_ICON);
    expect((await listProjects("u1"))[0]?.icon).toBe(DEFAULT_PROJECT_ICON);
  });

  test("a project created with an icon keeps it", async () => {
    const { createProject } = await import("../lib/projects/repo");
    const created = await createProject("u1", { name: "Bakery", slug: "bakery", icon: "🍰" });
    expect(created.icon).toBe("🍰");
  });

  test("a rename may change the icon alone, the name alone or both", async () => {
    const { createProject, renameProject } = await import("../lib/projects/repo");
    const created = await createProject("u1", { name: "Bakery", slug: "bakery", icon: "🍰" });

    const iconOnly = await renameProject(created.id, { icon: "🥐" });
    expect([iconOnly?.name, iconOnly?.icon]).toEqual(["Bakery", "🥐"]);

    const nameOnly = await renameProject(created.id, { name: "Boulangerie" });
    expect([nameOnly?.name, nameOnly?.icon]).toEqual(["Boulangerie", "🥐"]);

    const both = await renameProject(created.id, { name: "Cafe", icon: "☕" });
    expect([both?.name, both?.icon]).toEqual(["Cafe", "☕"]);
  });
});
