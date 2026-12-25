// Access in the panel: the two shapes of the access block — the
// owner's, with invitations, roles, requests and "who opens the site", and a member's,
// which reads all of it and holds only leaving and asking for more — plus what each
// refusal reads.
//
// The Lingui macro is compile-time only (Next transforms it, `bun test` does not), so
// the runtime stand-in renders the source labels; assertions are about those.

import { afterAll, afterEach, expect, mock, test } from "bun:test";
import * as navigation from "next/navigation";

import type { AccessCardProps } from "@/app/app/projects/[slug]/access-card";
import type { AccessInvite, AccessMember } from "@/app/app/projects/[slug]/access-people";
import type { AccessRequestRow } from "@/app/app/projects/[slug]/access-requests";

import * as linguiStandIn from "./helpers/lingui-macro";
import { borrowDom } from "./helpers/dom";
import { stubFetch } from "./helpers/fetch";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/projects/cake-shop/settings");

// mock.module is global to the whole run, so the rest of next/navigation is kept as it
// is and put back afterwards. The refresh and push calls are recorded per test.
const realNavigation = { ...navigation };
let refreshed = 0;
let pushedTo: string[] = [];
let search = "";

mock.module("next/navigation", () => ({
  ...realNavigation,
  useRouter: () => ({
    refresh: () => {
      refreshed += 1;
    },
    push: (href: string) => {
      pushedTo.push(href);
    },
  }),
  useSearchParams: () => new URLSearchParams(search),
}));

afterAll(() => {
  mock.module("next/navigation", () => realNavigation);
  // Last: the restore above has to land on the real globals, not happy-dom's.
  releaseDom();
});

const { act, cleanup, fireEvent, render, within } = await import("@testing-library/react");

// Menu items render in a portal on the body; `screen` would bind to the body of whichever
// DOM was current when the library was first imported in the run, so look it up each time.
const page = () => within(document.body);
const { AccessCard } = await import("@/app/app/projects/[slug]/access-card");


const OWNER = { userId: "owner", email: "max@mail.com", name: "Max" };
const ANNA: AccessMember = { userId: "anna", email: "anna@mail.com", name: "", role: "comment" };
const BOB: AccessMember = { userId: "bob", email: "bob@mail.com", name: "", role: "edit" };
const INVITE: AccessInvite = { id: "inv-1", email: "new@mail.com", role: "view" };
const CARL: AccessRequestRow = { id: "req-1", email: "carl@mail.com", name: "", currentRole: null, requestedRole: "edit" };

const PRIVATE: AccessCardProps["settings"] = {
  access: "invited",
  linkRole: "view",
  indexing: false,
  passwordOn: false,
  password: null,
};

/** The block's props for the owner; each test overrides what it is about. */
function props(over: Partial<AccessCardProps> = {}): AccessCardProps {
  return {
    projectSlug: "cake-shop",
    viewerId: OWNER.userId,
    role: "owner",
    owner: OWNER,
    members: [ANNA, BOB],
    invites: [INVITE],
    requests: [],
    settings: PRIVATE,
    link: "https://cake-shop.pages.example/",
    requestPending: false,
    blocked: false,
    ...over,
  };
}

/** The block as Anna, a member who may comment, reads it. */
function asAnna(over: Partial<AccessCardProps> = {}): ReturnType<typeof render> {
  return render(<AccessCard {...props({ viewerId: ANNA.userId, role: "comment", ...over })} />);
}

/** The value a choice menu shows on its button, found by the menu's accessible name. */
function shown(view: ReturnType<typeof render>, name: string): string {
  return view.getByRole("button", { name }).textContent ?? "";
}

/** Open a choice menu by its name; its items render in a portal, outside the view. */
async function openMenu(view: ReturnType<typeof render>, name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** Pick one option of a choice menu, the way the owner does. */
async function pick(view: ReturnType<typeof render>, name: string, option: string): Promise<void> {
  await openMenu(view, name);
  await act(async () => {
    fireEvent.click(page().getByRole("menuitemradio", { name: new RegExp(`^${option}`) }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** "Remove access" from a person's role menu. */
async function removeVia(view: ReturnType<typeof render>, name: string): Promise<void> {
  await openMenu(view, name);
  await act(async () => {
    fireEvent.click(page().getByRole("menuitem", { name: "Remove access" }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** A switch by its label. */
function switchLabelled(view: ReturnType<typeof render>, text: string): HTMLElement {
  return view.getByRole("switch", { name: text });
}

/** Record every request the block sends, answering each with the given status and body. */
function recordFetch(
  answer: (url: string) => { status: number; body: unknown } = () => ({ status: 200, body: {} }),
): Array<{ url: string; method: string; body: unknown }> {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  globalThis.fetch = stubFetch((input, init) => {
    const url = String(input);
    const raw = init?.body;
    calls.push({
      url,
      method: String(init?.method ?? "GET"),
      body: typeof raw === "string" ? JSON.parse(raw) : undefined,
    });
    const { status, body } = answer(url);
    return new Response(JSON.stringify(body), { status });
  });
  return calls;
}

/**
 * Let a fetch and the render it queues finish. Flushed rather than polled for: which
 * test file registered the DOM first decides whether React flushes such an update on
 * its own (see helpers/dom.ts), and `waitFor` would hang on the wrong side of that.
 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

const realFetch = globalThis.fetch;

afterEach(async () => {
  cleanup();
  globalThis.fetch = realFetch;
  refreshed = 0;
  pushedTo = [];
  search = "";
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

test("the owner sees everyone with a role to change, the invitations, and the invite field", () => {
  const view = render(<AccessCard {...props()} />);

  expect(view.getByRole("button", { name: "Invite" })).toBeTruthy();
  expect(shown(view, "Role for the invitation")).toBe("Can edit");
  // The owner's own row says both things about them, and only theirs does.
  const ownerRow = view.getByText(OWNER.email).closest("li");
  expect(ownerRow?.textContent).toContain("owner");
  expect(ownerRow?.textContent).toContain("you");
  // Each member and each invitation carries its role menu.
  expect(shown(view, `Role of ${ANNA.email}`)).toBe("Can comment");
  expect(shown(view, `Role of ${BOB.email}`)).toBe("Can edit");
  expect(shown(view, `Role of ${INVITE.email}`)).toBe("Can view");
  expect(view.getByText(INVITE.email).closest("li")?.textContent).toContain("invite sent");
  expect(view.queryByRole("button", { name: "Leave project" })).toBeNull();
  expect(view.getByRole("button", { name: "Copy link" })).toBeTruthy();
  // The head names the access the way the menu's button does.
  expect(view.container.querySelector("header")?.textContent).toContain("Private");
});

test("the role menu ends with Remove access, and only the owner's rows have one", async () => {
  const view = render(<AccessCard {...props()} />);
  await openMenu(view, `Role of ${ANNA.email}`);
  expect(page().getAllByRole("menuitemradio").map((item) => item.textContent?.split(/(?=[A-Z][a-z]+s )/)[0])).toHaveLength(3);
  expect(page().getByRole("menuitem", { name: "Remove access" })).toBeTruthy();
});

test("a member reads everything, changes nothing, and holds only leaving and asking for more", () => {
  const view = asAnna();

  expect(view.container.textContent).toContain("Your role: Can comment.");
  expect(view.container.textContent).toContain("Access is managed by the project's owner.");
  expect(view.queryByRole("button", { name: "Invite" })).toBeNull();
  expect(view.queryByRole("button", { name: /^Role of / })).toBeNull();
  expect(view.queryByRole("button", { name: "Who opens the site" })).toBeNull();
  // Roles are read as words.
  expect(view.getByText(BOB.email).closest("li")?.textContent).toContain("Can edit");
  expect(view.getByText(INVITE.email).closest("li")?.textContent).toContain("Can view");
  expect(view.getByText(INVITE.email).closest("li")?.textContent).toContain("invite sent");
  expect(view.getByRole("button", { name: "Leave project" })).toBeTruthy();
  // "Who opens the site" is a line to read, not a form.
  expect(view.container.textContent).toContain("Invited only");
  // Below "Can edit" there is access to ask for, with no role to choose.
  expect(view.getByRole("button", { name: "Request access to the project" })).toBeTruthy();
});

test("a member who already edits has nothing higher to ask for", () => {
  const view = render(<AccessCard {...props({ viewerId: BOB.userId, role: "edit" })} />);
  expect(view.queryByRole("button", { name: /Request access/ })).toBeNull();
});

test("a member whose request waits reads that it was sent, not the button", () => {
  const view = asAnna({ requestPending: true });
  expect(view.queryByRole("button", { name: /Request access/ })).toBeNull();
  expect(view.getByRole("status").textContent).toContain("Request sent.");
});

test("asking for access posts the request with no role and says it was sent", async () => {
  const calls = recordFetch(() => ({ status: 200, body: { status: "sent" } }));
  const view = asAnna();
  fireEvent.click(view.getByRole("button", { name: "Request access to the project" }));
  await settle();

  expect(calls).toEqual([{ url: "/api/projects/cake-shop/requests", method: "POST", body: undefined }]);
  expect(view.getByRole("status").textContent).toContain("Request sent.");
});

test("inviting sends the email with the picked role and repaints the list", async () => {
  const calls = recordFetch(() => ({ status: 201, body: {} }));
  const view = render(<AccessCard {...props({ members: [], invites: [] })} />);
  fireEvent.change(view.getByRole("textbox", { name: "Email of the person to invite" }), {
    target: { value: "anna@mail.com" },
  });
  await pick(view, "Role for the invitation", "Can comment");
  fireEvent.click(view.getByRole("button", { name: "Invite" }));
  await settle();

  expect(calls).toEqual([
    { url: "/api/projects/cake-shop/access", method: "POST", body: { email: "anna@mail.com", role: "comment" } },
  ]);
  expect(refreshed).toBe(1);
});

test("each refusal of an invitation is said in the owner's own terms", async () => {
  const cases: Array<[string, number, string]> = [
    ["own_project", 409, "This is your project."],
    ["already_granted", 409, "That person already has access. Change their role in the list."],
    ["already_invited", 409, "That email is already invited. Change its role in the list."],
    ["too_many", 429, "Too many attempts."],
  ];
  for (const [code, status, expected] of cases) {
    recordFetch(() => ({ status, body: { code, error: "x" } }));
    const view = render(<AccessCard {...props({ members: [], invites: [] })} />);
    fireEvent.change(view.getByRole("textbox", { name: "Email of the person to invite" }), {
      target: { value: "someone@mail.com" },
    });
    fireEvent.click(view.getByRole("button", { name: "Invite" }));
    await settle();
    expect(view.container.textContent).toContain(expected);
    cleanup();
  }
});

test("a member's role is saved on the pick, and a refusal puts the old one back", async () => {
  let ok = true;
  const calls = recordFetch(() => (ok ? { status: 200, body: {} } : { status: 500, body: { error: "no" } }));
  const view = render(<AccessCard {...props()} />);
  const anna = `Role of ${ANNA.email}`;

  await pick(view, anna, "Can edit");
  await settle();
  expect(calls).toEqual([{ url: "/api/projects/cake-shop/access/anna", method: "PATCH", body: { role: "edit" } }]);
  expect(refreshed).toBe(1);

  // A save that does not land must not leave the owner reading a role the person does
  // not hold.
  ok = false;
  await pick(view, anna, "Can view");
  await settle();
  expect(shown(view, anna)).toBe("Can edit");
  expect(view.container.textContent).toContain("Could not change the role.");
});

test("an invitation's role and its withdrawal go to the invitation's own address", async () => {
  const calls = recordFetch();
  const view = render(<AccessCard {...props({ members: [] })} />);
  await pick(view, `Role of ${INVITE.email}`, "Can comment");
  await settle();
  await removeVia(view, `Role of ${INVITE.email}`);
  await settle();

  expect(calls).toEqual([
    { url: "/api/projects/cake-shop/access/invites/inv-1", method: "PATCH", body: { role: "comment" } },
    { url: "/api/projects/cake-shop/access/invites/inv-1", method: "DELETE", body: undefined },
  ]);
});

test("taking a member's access away asks the endpoint for that person and repaints", async () => {
  const calls = recordFetch(() => ({ status: 200, body: { status: "revoked", left: false } }));
  const view = render(<AccessCard {...props({ members: [ANNA], invites: [] })} />);
  await removeVia(view, `Role of ${ANNA.email}`);
  await settle();

  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["DELETE /api/projects/cake-shop/access/anna"]);
  expect(refreshed).toBe(1);
});

test("leaving asks once, then takes the person back to their own sites", async () => {
  const calls = recordFetch(() => ({ status: 200, body: { status: "revoked", left: true } }));
  const view = asAnna();
  fireEvent.click(view.getByRole("button", { name: "Leave project" }));
  // Armed, not done: leaving cannot be undone from here.
  expect(calls).toHaveLength(0);
  expect(view.container.textContent).toContain("Only its owner can give the access back.");

  fireEvent.click(view.getByRole("button", { name: "Leave" }));
  await settle();

  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["DELETE /api/projects/cake-shop/access/anna"]);
  // The project is no longer theirs to open, so the page cannot stay.
  expect(pushedTo).toEqual(["/"]);
});

test("the owner opens the project by link on the pick; indexing says why it waits", async () => {
  const calls = recordFetch();
  const view = render(<AccessCard {...props()} />);
  // Invited only: no role by link, no password, and indexing is held off.
  expect(view.queryByRole("button", { name: "Role by link" })).toBeNull();
  expect(view.queryByRole("switch", { name: "Password" })).toBeNull();
  expect(switchLabelled(view, "Search engine indexing").getAttribute("aria-disabled")).toBe("true");
  expect(view.container.textContent).toContain("Not available while only invited people can open the site.");

  await pick(view, "Who opens the site", "Anyone with the link");
  await settle();
  expect(calls).toEqual([{ url: "/api/projects/cake-shop/visibility", method: "PUT", body: { access: "link" } }]);
  expect(refreshed).toBe(1);
});

test("open by link, the owner sets the role by link, sees the password and indexing waits on it", async () => {
  const calls = recordFetch();
  const view = render(
    <AccessCard
      {...props({ settings: { access: "link", linkRole: "view", indexing: true, passwordOn: true, password: "s3cret-pass" } })}
    />,
  );
  // The owner reads the value back to copy it; with it on, indexing is not in force.
  expect(view.getByText("s3cret-pass")).toBeTruthy();
  expect(view.getByRole("button", { name: "Copy the password" })).toBeTruthy();
  expect(switchLabelled(view, "Search engine indexing").getAttribute("aria-disabled")).toBe("true");
  expect(view.container.textContent).toContain("Not available with a password.");
  expect(view.container.querySelector("header")?.textContent).toContain("Password");
  // "Can edit" is never a role by link.
  await openMenu(view, "Role by link");
  expect(page().getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual(["Can view", "Can comment"]);
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

  await pick(view, "Role by link", "Can comment");
  await settle();
  expect(calls).toEqual([{ url: "/api/projects/cake-shop/visibility", method: "PUT", body: { linkRole: "comment" } }]);
});

test("a password shorter than the floor is refused with the reason", async () => {
  const calls = recordFetch(() => ({ status: 400, body: { code: "too_short", min: 6 } }));
  const view = render(
    <AccessCard {...props({ settings: { ...PRIVATE, access: "link" } })} />,
  );
  await act(async () => {
    fireEvent.click(switchLabelled(view, "Password"));
  });
  fireEvent.change(view.getByRole("textbox", { name: "Password for the project" }), { target: { value: "abc" } });
  fireEvent.click(view.getByRole("button", { name: "Save" }));
  await settle();

  expect(calls).toEqual([
    { url: "/api/projects/cake-shop/password", method: "PUT", body: { on: true, password: "abc" } },
  ]);
  expect(view.container.textContent).toContain("The password needs at least 6 characters.");
});

test("a request is granted with the role picked in advance, or declined", async () => {
  const calls = recordFetch(() => ({ status: 200, body: { status: "granted" } }));
  const view = render(<AccessCard {...props({ requests: [CARL] })} />);
  expect(view.container.textContent).toContain("asks for access");
  expect(shown(view, "Role to grant carl@mail.com")).toBe("Can edit");

  await pick(view, "Role to grant carl@mail.com", "Can view");
  fireEvent.click(view.getByRole("button", { name: "Grant" }));
  await settle();
  fireEvent.click(view.getByRole("button", { name: "Decline" }));
  await settle();

  expect(calls).toEqual([
    { url: "/api/projects/cake-shop/requests/req-1", method: "POST", body: { role: "view" } },
    { url: "/api/projects/cake-shop/requests/req-1", method: "POST", body: { decision: "decline" } },
  ]);
  expect(refreshed).toBe(2);
});

test("a member never sees the requests, even when the server hands them over", () => {
  const view = asAnna({ requests: [CARL] });
  expect(view.container.textContent).not.toContain("carl@mail.com");
});

test("arriving from the email's Decline, the request opens on the decline question", async () => {
  search = "request=req-1&decline=1";
  const calls = recordFetch(() => ({ status: 200, body: { status: "declined" } }));
  const view = render(<AccessCard {...props({ requests: [CARL] })} />);
  expect(view.container.textContent).toContain("Decline the request?");
  expect(view.queryByRole("button", { name: "Grant" })).toBeNull();

  fireEvent.click(view.getByRole("button", { name: "Decline" }));
  await settle();
  expect(calls).toEqual([
    { url: "/api/projects/cake-shop/requests/req-1", method: "POST", body: { decision: "decline" } },
  ]);
});

test("an email link to a request already decided opens the block without a question", () => {
  search = "request=req-gone&decline=1";
  const view = render(<AccessCard {...props({ requests: [CARL] })} />);
  expect(view.container.textContent).not.toContain("Decline the request?");
  expect(view.getByRole("button", { name: "Grant" })).toBeTruthy();
});
