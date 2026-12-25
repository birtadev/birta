import { expect, test } from "bun:test";

import { accountInitials, accountNick } from "@/lib/account/nick";
import { listDay } from "@/lib/format";

test("the nick is the email before the @", () => {
  expect(accountNick("ivan.petrov@pages.example")).toBe("ivan.petrov");
});

test("initials come from the first and the last word, of a name or of a nick", () => {
  expect(accountInitials("Maria del Alvarez")).toBe("MA");
  expect(accountInitials("ivan.petrov")).toBe("IP");
  expect(accountInitials("maria")).toBe("M");
  expect(accountInitials("")).toBe("");
});

test("a list's day is a word when it is near and carries the year when it is another", () => {
  const now = "2026-01-01T05:00:00.000Z";
  expect(listDay("en", "2026-01-01T00:10:00.000Z", now)).toBe("today");
  expect(listDay("en", "2025-12-31T23:00:00.000Z", now)).toBe("yesterday");
  expect(listDay("en", "2025-12-12T10:00:00.000Z", now)).toBe("Dec 12, 2025");
  expect(listDay("en", "2026-01-12T10:00:00.000Z", "2026-02-20T00:00:00.000Z")).toBe("Jan 12");
});
