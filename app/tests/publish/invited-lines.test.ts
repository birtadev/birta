// What a creation or a share says about each email it was given.
import { expect, test } from "bun:test";

import { invitedLines, parseInvitedLines } from "@/lib/publish/projects-access";
import { shareResultLines } from "@/lib/publish/settings-sharing";

test("the owner's own email is said as not invited, and survives the server's answer", () => {
  const lines = parseInvitedLines([
    { email: "me@example.com", role: "edit", how: "owner" },
    { email: "anna@example.com", role: "view", how: "invite" },
  ]);
  expect(lines.map((line) => line.how)).toEqual(["owner", "invite"]);
  const text = invitedLines(lines, true);
  expect(text[0]).toContain("me@example.com is the owner's own email");
  expect(text[0]).toContain("no invitation went out");
  expect(text[1]).toContain("an invitation email went out");
});

test("an instance without mail promises no email to anyone", () => {
  const [created] = invitedLines([{ email: "anna@example.com", role: "view", how: "invite" }], false);
  expect(created).toContain("Birta sends no mail here");
  const shared = shareResultLines(
    "Cake",
    [
      { email: "anna@example.com", role: "view", outcome: "invited" },
      { email: "bob@example.com", role: "view", outcome: "granted" },
    ],
    false,
  );
  expect(shared).toContain("Birta sends no mail here");
  expect(shared).not.toContain("went out");
});
