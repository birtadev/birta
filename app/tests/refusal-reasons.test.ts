// What an instance says about a ban and a block: its administrator did it. An instance has no
// rules page of its own to refer to, so none of the texts mentions one.

import { expect, test } from "bun:test";

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { accountBannedText, projectBlockedText } from "@/lib/admin/refusals";
import { renderAccountBanned } from "@/lib/email/account-banned";
import { renderProjectBlocked } from "@/lib/email/project-blocked";

const APPEAL = "If you believe this is a mistake, contact your administrator.";
const i18n = getI18nInstance("en");

test("a refusal names the administrator", () => {
  expect(accountBannedText()).toStartWith("Your account has been suspended by an administrator. ");
  expect(projectBlockedText()).toStartWith("This project has been blocked by an administrator. ");
});

test("so do the emails", () => {
  expect(renderAccountBanned({ productName: "Birta", supportEmail: null, i18n }).text).toContain(
    `Your Birta account has been suspended by an administrator. Your sites no longer open. ${APPEAL}`,
  );
  const rendered = renderProjectBlocked({
    productName: "Birta",
    projectName: "Cake",
    address: "cake.pages.example",
    supportEmail: null,
    i18n,
  });
  expect(rendered.text).toContain(
    `Your project Cake (cake.pages.example) has been blocked by an administrator. Its site no longer opens. ${APPEAL}`,
  );
});
