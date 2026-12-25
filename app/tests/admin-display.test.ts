// The page held inside a list, the list a record returns to, the record's actions menu and the project block mark.

import { expect, test } from "bun:test";

import { clampPage, listBackPath } from "@/lib/admin/display";
import { blockMark, personActions } from "@/lib/admin/record-view";

test("the page shown is held between the first and the last", () => {
  expect(clampPage(0, 120, 50)).toBe(1);
  expect(clampPage(9, 120, 50)).toBe(3);
  expect(clampPage(5, 0, 50)).toBe(1);
});

test("the breadcrumb returns to the list with only its own parameters", () => {
  expect(listBackPath(undefined)).toBe("/admin");
  expect(listBackPath("")).toBe("/admin");
  expect(listBackPath("q=anna&slice=banned&page=3")).toBe("/admin?q=anna&slice=banned&page=3");
  expect(listBackPath("q=a%26b&evil=1&page=1")).toBe("/admin?q=a%26b");
  expect(listBackPath("page=2.5&slice=all")).toBe("/admin");
  expect(listBackPath("//evil.example/x")).toBe("/admin");
});

const base = { admin: false, banned: false, passwordIssued: false };

test("the actions menu holds only what applies to the account", () => {
  expect(personActions(base)).toEqual({ main: ["generate_password", "new_invite_link"], ban: ["ban"] });
  expect(personActions({ ...base, passwordIssued: true })).toEqual({
    main: ["generate_new_password", "remove_password", "new_invite_link"],
    ban: ["ban"],
  });
  expect(personActions({ ...base, admin: true }).ban).toEqual([]);
  expect(personActions({ ...base, admin: true, banned: true }).ban).toEqual(["lift_ban"]);
});

test("a project's mark is its own block first, then the owner's ban", () => {
  expect(blockMark(true, true)).toBe("blocked");
  expect(blockMark(true, false)).toBe("blocked");
  expect(blockMark(false, true)).toBe("owner_ban");
  expect(blockMark(false, false)).toBeNull();
});
