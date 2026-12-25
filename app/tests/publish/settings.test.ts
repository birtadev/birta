// The shared wording: what an agent is told about a
// project's settings, address by address and state by state.
//
// Asserted here rather than through either connection, because this is the one copy of
// it: both surfaces render from these functions, so a sentence that stops saying what
// happened is a product change, not a formatting change.

import { describe, expect, test } from "bun:test";

import {
  cannotRevokeOwnerMessage,
  domainAlreadyConnectedMessage,
  domainCheckedMessage,
  domainCheckMissedActiveMessage,
  domainCheckTooSoonMessage,
  domainConnectedMessage,
  domainDisconnectWarning,
  domainDisconnectedMessage,
  domainStillPendingMessage,
  domainTakenMessage,
  domainVerifiedMessage,
  MAX_LISTED_EMAILS,
  noDomainMessage,
  noSuchMemberMessage,
  passwordRefusedMessage,
  projectAccessSetMessage,
  registrarLines,
  renderProjectSettings,
  revokeWarningMessage,
  revokedMessage,
  roleChangedMessage,
  SETTINGS_TOOL_NAMES,
  SETTINGS_TOOL_SPECS,
  shareResultLines,
  type ProjectSettings,
} from "@/lib/publish";

const REGISTRAR = { ip: "203.0.113.10", cname: "cake.pages.example" };

const BARE: ProjectSettings = {
  name: "Cake",
  slug: "cake",
  address: "cake.pages.example",
  role: "owner",
  branding: { shown: true },
  access: { general: "invited", linkRole: "view", passwordOn: false, indexing: false },
  domain: null,
  registrar: REGISTRAR,
  domainsAvailable: true,
  owner: { email: "owner@mail.com", name: "Maria" },
  members: [],
  invites: [],
  requests: [],
  you: "owner@mail.com",
};

describe("the settings summary", () => {
  test("names the project by both identities and every setting it has", () => {
    const text = renderProjectSettings(BARE, "Birta");
    expect(text).toContain('"Cake"');
    expect(text).toContain("address cake");
    expect(text).toContain("cake.pages.example");
    expect(text).toContain("Branding:");
    expect(text).toContain("Who opens the site:");
    expect(text).toContain("Own domain:");
    expect(text).toContain("People with access:");
  });

  test("says the empty states out loud", () => {
    const text = renderProjectSettings(BARE, "Birta");
    // A project with no domain and nobody else on it: an agent that heard nothing
    // about either would report not knowing.
    expect(text).toContain("Own domain: none connected");
    expect(text).toContain("shared with nobody else");
  });

  test("reports the general access, and the password and indexing only where they mean something", () => {
    const closed = renderProjectSettings(BARE, "Birta");
    expect(closed).toContain("Who opens the site: invited only");
    // Invited only, nobody outside reaches the address: a password or indexing line
    // would describe a door that does not exist.
    expect(closed).not.toContain("Password:");
    expect(closed).not.toContain("Indexing:");
    expect(closed).toContain("set_project_access");

    const guarded = renderProjectSettings(
      { ...BARE, access: { general: "link", linkRole: "comment", passwordOn: true, indexing: true } },
      "Birta",
    );
    expect(guarded).toContain("Who opens the site: anyone with the link");
    expect(guarded).toContain("who can comment");
    // Whether a password is on, never what it is.
    expect(guarded).toContain("Password: on");
    // A password keeps search engines out whatever the flag says, so the line says off.
    expect(guarded).toContain("Indexing: off");
  });

  test("reports the branding a visitor sees, and that the owner can hide it", () => {
    const shown = renderProjectSettings(BARE, "Birta");
    expect(shown).toContain("visitors see the line");
    expect(shown).toContain("set_site_mark with show: false");
    expect(shown).not.toContain("plan");

    const hidden = renderProjectSettings(
      { ...BARE, branding: { shown: false } },
      "Birta",
    );
    expect(hidden).toContain("Branding: hidden");
  });

  test("carries the brand it was handed, never one of its own", () => {
    expect(renderProjectSettings(BARE, "Acme Sites")).toContain("made with Acme Sites");
    expect(renderProjectSettings(BARE, "Acme Sites")).not.toContain("Birta");
  });

  test("a waiting domain comes with what to set at the registrar and how to go on", () => {
    const text = renderProjectSettings(
      { ...BARE, domain: { domain: "shop.example.com", state: "pending" } },
      "Birta",
    );
    expect(text).toContain("shop.example.com — waiting to be checked");
    expect(text).toContain("does not open on it yet");
    expect(text).toContain("203.0.113.10");
    expect(text).toContain("verify_domain");
  });

  test("an active domain says the site opens there and the standard address still works", () => {
    const text = renderProjectSettings(
      { ...BARE, domain: { domain: "shop.example.com", state: "active" } },
      "Birta",
    );
    expect(text).toContain("active");
    expect(text).toContain("secure connection");
    expect(text).toContain("cake.pages.example keeps working");
  });

  test("the people are the owner and every member with their role", () => {
    const text = renderProjectSettings(
      {
        ...BARE,
        members: [
          { email: "anna@mail.com", role: "edit" },
          { email: "bob@mail.com", name: "Bob", role: "view" },
        ],
      },
      "Birta",
    );
    expect(text).toContain("the owner, Maria (owner@mail.com)");
    expect(text).toContain("  - anna@mail.com — can edit");
    expect(text).toContain("  - Bob (bob@mail.com) — can view");
    expect(text).not.toContain("shared with nobody else");
  });

  test("waiting invitations and requests are listed apart from the members", () => {
    // An invitation is not a member yet and a request is not access yet: folding either
    // into the members would tell the owner someone is in.
    const text = renderProjectSettings(
      {
        ...BARE,
        invites: [{ email: "new@mail.com", role: "comment" }],
        requests: [{ email: "ask@mail.com", name: "Ask", requestedRole: "edit" }],
      },
      "Birta",
    );
    expect(text).toContain("Invited, no account yet");
    expect(text).toContain("  - new@mail.com — can comment");
    expect(text).toContain("Asking for access");
    expect(text).toContain('Ask (ask@mail.com) asks for "can edit"');
  });

  test("the reader is told which of the people they are", () => {
    const owner = renderProjectSettings(BARE, "Birta");
    expect(owner).toContain("You: owner@mail.com — the account this connection works under.");

    const member = renderProjectSettings(
      {
        ...BARE,
        role: "comment",
        registrar: null,
        members: [{ email: "anna@mail.com", role: "comment" }],
        you: "anna@mail.com",
      },
      "Birta",
    );
    expect(member).toContain("You: anna@mail.com — the account");
    expect(member).not.toContain("You: owner@mail.com");

    // An older server, or access gone between the two reads: no guess at somebody else's email.
    const nobody = renderProjectSettings({ ...BARE, you: "" }, "Birta");
    expect(nobody).toContain("You: unknown — the connection could not tell which account");
    expect(nobody).not.toContain("You: owner@mail.com");
  });

  test("a member is told the settings are the owner's to change", () => {
    const text = renderProjectSettings({ ...BARE, role: "edit", registrar: null }, "Birta");
    // Even an editor: the settings stay with the owner whatever the role.
    expect(text).toContain("Your role here: can edit.");
    expect(text).toContain("the owner's to change");
    // Nothing to copy into a registrar: they cannot connect a domain.
    expect(text).not.toContain("203.0.113.10");
    // And no tool they cannot call: naming one would coach them into a refusal.
    expect(text).not.toContain("set_site_mark");
    expect(text).not.toContain("connect_domain");
    expect(text).not.toContain("set_project_access");
    expect(text).toContain("The owner can hide it");
    expect(text).toContain("The owner can connect a domain of their own");
  });

  test("the registrar lines give both records, verbatim", () => {
    const lines = registrarLines(REGISTRAR).join("\n");
    expect(lines).toContain("A record pointing at 203.0.113.10");
    expect(lines).toContain("CNAME record pointing at cake.pages.example");
  });
});

describe("changing who reaches the project", () => {
  test("opening by link says what the project address does and what stays closed", () => {
    const text = projectAccessSetMessage("Cake", "link", "comment", false, false);
    expect(text).toContain('Access to "Cake" is set.');
    expect(text).toContain("who can comment");
    // Versions and the draft never open by link: said so the agent does
    // not hand a version address to someone outside.
    expect(text).toContain("Version and draft addresses still open only for the owner");
    expect(text).toContain("Search engines do not index the project address.");
    expect(text).not.toContain("password");
  });

  test("a password the agent cannot touch is said to still be on, and to keep indexing off", () => {
    const text = projectAccessSetMessage("Cake", "link", "view", true, true);
    expect(text).toContain("A password still guards the link");
    expect(text).toContain("Search engines do not index the project address.");
  });

  test("closing to invited only says no more than that", () => {
    const text = projectAccessSetMessage("Cake", "invited", "view", true, true);
    expect(text).toContain("invited only");
    // The password and indexing mean nothing while nobody outside reaches the address.
    expect(text).not.toContain("password");
    expect(text).not.toContain("Search engines");
  });

  test("the password is refused as the owner's, with nothing changed", () => {
    const text = passwordRefusedMessage();
    expect(text).toContain("set only by the project's owner");
    expect(text).toContain("Nothing was changed.");
  });

  test("a sharing answer accounts for every address, in the order they were named", () => {
    const text = shareResultLines("Cake", [
      { email: "anna@mail.com", role: "edit", outcome: "granted" },
      { email: "nobody@mail.com", role: "view", outcome: "invited" },
      { email: "owner@mail.com", role: "edit", outcome: "own-project" },
      { email: "bob@mail.com", role: "edit", outcome: "already-granted" },
      { email: "eve@mail.com", role: "comment", outcome: "already-invited" },
    ], true);
    expect(text.indexOf("anna@mail.com")).toBeLessThan(text.indexOf("nobody@mail.com"));
    expect(text).toContain("anna@mail.com — now can edit");
    // An email without an account is an invitation, not a dead end: the
    // role it carries is said, and when it starts.
    expect(text).toContain("nobody@mail.com — no account uses this email yet");
    expect(text).toContain("the role (can view) starts when they first sign in");
    expect(text).toContain("owner's own email");
    expect(text).toContain("already has access");
    expect(text).toContain("already invited, so nothing was sent again");
  });

  test("a repeated share points at change_role rather than pretending to change the role", () => {
    // Sharing again with another role does not move it; the line says
    // which tool does, so the agent does not report a change that never happened.
    const text = shareResultLines("Cake", [
      { email: "anna@mail.com", role: "view", outcome: "already-granted" },
      { email: "new@mail.com", role: "view", outcome: "already-invited" },
    ], true);
    expect(text.match(/change_role/g)?.length).toBe(2);
  });

  test("a role change says whose role it is and what it now is", () => {
    expect(roleChangedMessage("anna@mail.com", "comment", "Cake", false)).toBe(
      'anna@mail.com now can comment in "Cake".',
    );
    expect(roleChangedMessage("new@mail.com", "view", "Cake", true)).toContain(
      "The invitation of new@mail.com",
    );
  });

  test("a spelling folded into a line above is named, not dropped", () => {
    const text = shareResultLines(
      "Cake",
      [{ email: "anna@mail.com", role: "edit", outcome: "granted" }],
      true,
      ["ANNA@mail.com"],
    );
    expect(text).toContain("ANNA@mail.com — the same address as one above");
  });

  test("the revoke warning says the consequence, that nothing happened, and how to go on", () => {
    const text = revokeWarningMessage("anna@mail.com", "Cake");
    expect(text).toContain("Nothing has changed");
    expect(text).toContain("disappears from their panel");
    expect(text).toContain("stays part of the project");
    expect(text).toContain("confirm: true");
  });

  test("the revoke itself says what the person keeps and what the owner can still do", () => {
    const text = revokedMessage("anna@mail.com", "Cake");
    expect(text).toContain("no longer reaches");
    expect(text).toContain("stays part of the project");
    expect(text).toContain("share it with them again");
  });

  test("an owner and an unknown address are told apart", () => {
    expect(cannotRevokeOwnerMessage("Cake")).toContain("cannot be taken off their own");
    expect(noSuchMemberMessage("nobody@mail.com", "Cake")).toContain("nobody@mail.com");
  });
});

describe("the own domain", () => {
  test("a connected domain waits, and the answer carries the registrar values", () => {
    const text = domainConnectedMessage("shop.example.com", "cake.pages.example", REGISTRAR);
    expect(text).toContain("waiting to be checked");
    expect(text).toContain("cake.pages.example works as before");
    expect(text).toContain("203.0.113.10");
    expect(text).toContain("verify_domain");
  });

  test("a verified domain is live and secured without the owner doing anything else", () => {
    const text = domainVerifiedMessage("shop.example.com", "cake.pages.example");
    expect(text).toContain("active");
    expect(text).toContain("set up automatically");
  });

  test("a check that found nothing changes nothing and says what to look at", () => {
    const text = domainStillPendingMessage("shop.example.com", REGISTRAR);
    expect(text).toContain("does not point at us yet");
    expect(text).toContain("nothing changed");
    expect(text).toContain("203.0.113.10");
  });

  test("which sentence a completed check gets is decided in one place", () => {
    const verified = domainCheckedMessage(
      { domain: "shop.example.com", verified: true, active: true },
      "cake.pages.example",
      REGISTRAR,
    );
    expect(verified).toContain("set up automatically");
    // Missed, but still live: the site keeps opening, and saying "still waiting" would
    // read as the site being down.
    const missed = domainCheckedMessage(
      { domain: "shop.example.com", verified: false, active: true },
      "cake.pages.example",
      REGISTRAR,
    );
    expect(missed).toContain("stays active");
    const waiting = domainCheckedMessage(
      { domain: "shop.example.com", verified: false, active: false },
      "cake.pages.example",
      REGISTRAR,
    );
    expect(waiting).toContain("does not point at us yet");
    expect(waiting).toContain("203.0.113.10");
  });

  test("a check that missed a live domain does not take it out of service", () => {
    const text = domainCheckMissedActiveMessage("shop.example.com");
    expect(text).toContain("stays active");
  });

  test("a domain live elsewhere stays waiting here, and pending reserves nothing", () => {
    const text = domainTakenMessage("shop.example.com");
    expect(text).toContain("already active on another project");
    expect(text).toContain("reserves nothing");
  });

  test("a check refused by the budget is not a failed check, and quotes the budget", () => {
    const once = domainCheckTooSoonMessage("shop.example.com", { windowSeconds: 60, max: 1 });
    expect(once).toContain("does not count as a check that failed");
    // Both numbers are the deployment's, not this package's idea of them.
    expect(once).toContain("less than 60 seconds ago");
    const several = domainCheckTooSoonMessage("shop.example.com", { windowSeconds: 300, max: 3 });
    expect(several).toContain("checked 3 times in the last 300 seconds");
    expect(several).toContain("Wait 300 seconds");
  });

  test("the disconnect warning names the domain and where the site goes instead", () => {
    const text = domainDisconnectWarning("shop.example.com", "cake.pages.example");
    expect(text).toContain("Nothing has changed");
    expect(text).toContain("stops opening on it");
    expect(text).toContain("cake.pages.example");
    expect(text).toContain("confirm: true");
  });

  test("a disconnected domain is free again straight away", () => {
    const text = domainDisconnectedMessage("shop.example.com", "cake.pages.example");
    expect(text).toContain("cake.pages.example");
    expect(text).toContain("free again");
  });

  test("a project with no domain is told that, not given an error", () => {
    expect(noDomainMessage("Cake", "cake.pages.example")).toContain("no own domain connected");
    expect(domainAlreadyConnectedMessage("shop.example.com")).toContain("shop.example.com");
    // A race leaves the name unknown; it is left out rather than invented.
    expect(domainAlreadyConnectedMessage(null)).toContain("a domain of its own");
  });
});

describe("the tool surface the connection registers", () => {
  test("every named tool has a spec, and every spec is named", () => {
    expect(Object.keys(SETTINGS_TOOL_SPECS).sort()).toEqual([...SETTINGS_TOOL_NAMES].sort());
  });

  test("the destructive two ask for a confirmation, and nothing else does", () => {
    const confirming = SETTINGS_TOOL_NAMES.filter(
      (name) => "confirm" in SETTINGS_TOOL_SPECS[name].inputSchema,
    );
    expect(confirming.sort()).toEqual(["disconnect_domain", "revoke_access"]);
    for (const name of confirming) {
      // The flag counts only on the call that carries it: there is nothing to expire.
      expect(SETTINGS_TOOL_SPECS[name].description).toContain("first call");
    }
  });

  test("the sharing list names its cap, in the description and in the schema", () => {
    const share = SETTINGS_TOOL_SPECS.share_project;
    expect(share.description).toContain(String(MAX_LISTED_EMAILS));
    // Refused before it is sent: the model is told to split the list, not to retry it.
    expect(share.inputSchema.emails.safeParse(
      Array.from({ length: MAX_LISTED_EMAILS + 1 }, (_, i) => `p${i}@mail.com`),
    ).success).toBe(false);
    expect(share.inputSchema.emails.safeParse(["a@mail.com"]).success).toBe(true);
  });

  test("every tool takes the project by its address, never by its name", () => {
    for (const name of SETTINGS_TOOL_NAMES) {
      expect(SETTINGS_TOOL_SPECS[name].inputSchema).toHaveProperty("project");
      expect(SETTINGS_TOOL_SPECS[name].description).not.toContain("project name");
    }
  });
});

test("a server without own domains names none and no tool for one", () => {
  const text = renderProjectSettings({ ...BARE, address: "panel.example/s/cake/", registrar: null, domainsAvailable: false }, "Birta");
  expect(text).toContain("Own domain: not available on this server.");
  expect(text).not.toContain("connect_domain");
});
