// The webhooks section of the settings page and its window:
// what a row says, the switch, and what the window sends on save, test and delete.
//
// The Lingui macro is compile-time only, so the runtime stand-in renders source labels.

import { afterAll, afterEach, expect, mock, test } from "bun:test";

import type { WebhookView } from "@/lib/webhooks/view";

import { borrowDom } from "./helpers/dom";
import { stubFetch } from "./helpers/fetch";
import * as linguiStandIn from "./helpers/lingui-macro";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://app.example.test/app/settings");
const realFetch = globalThis.fetch;

afterAll(() => {
  // Before the DOM goes: the restore has to land on the real global.
  globalThis.fetch = realFetch;
  releaseDom();
});

const { act, cleanup, fireEvent, render, within } = await import("@testing-library/react");
const { WebhooksSection } = await import("@/app/app/settings/webhooks-section");

afterEach(async () => {
  cleanup();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
});

const AGENTS = [
  { handle: "grok", label: "Grok" },
  { handle: "claude", label: "Claude Code" },
];

function hook(over: Partial<WebhookView> = {}): WebhookView {
  return {
    id: "w1",
    name: "Grok Bot",
    url: "https://hooks.example.com/routine/4f1c",
    hasKey: true,
    enabled: true,
    onMessage: true,
    messageMode: "mention",
    agentScope: "selected",
    handles: ["grok"],
    onLead: true,
    lastFailed: false,
    ...over,
  };
}

interface Sent {
  url: string;
  method: string;
  body: unknown;
}

/** Record every request and answer it with what `respond` returns. */
function server(respond: (sent: Sent) => Response): Sent[] {
  const seen: Sent[] = [];
  globalThis.fetch = stubFetch(async (input, init) => {
    const sent: Sent = {
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
    };
    seen.push(sent);
    return respond(sent);
  });
  return seen;
}

const page = (): ReturnType<typeof within> => within(document.body);

async function click(element: Element | null): Promise<void> {
  await act(async () => {
    fireEvent.click(element ?? document.body);
  });
}

test("a row says where it posts and what it listens to; a failed delivery is marked", () => {
  render(
    <WebhooksSection
      initial={[hook(), hook({ id: "w2", name: "CRM", onMessage: false, lastFailed: true, url: "https://hooks.example.com/birta" })]}
      agents={AGENTS}
    />,
  );
  expect(page().getByText("Webhooks")).toBeTruthy();
  expect(page().getByText("Add webhook")).toBeTruthy();
  expect(page().getByText("hooks.example.com/routine/4f1c · My messages: mentions of @grok · New lead")).toBeTruthy();
  expect(page().getByText("hooks.example.com/birta · New lead")).toBeTruthy();
  expect(page().getAllByText("Last delivery failed")).toHaveLength(1);
});

test("the other variants read in the row too", () => {
  render(
    <WebhooksSection
      initial={[
        hook({ agentScope: "any", onLead: false }),
        hook({ id: "w2", messageMode: "all", onLead: false }),
      ]}
      agents={AGENTS}
    />,
  );
  expect(page().getByText(/My messages: mentions of my agents$/)).toBeTruthy();
  expect(page().getByText(/My messages: all$/)).toBeTruthy();
});

test("the switch saves at once and comes back when the save fails", async () => {
  let ok = true;
  const seen = server(() => (ok ? Response.json({ webhook: hook({ enabled: false }) }) : Response.json({}, { status: 500 })));
  const view = render(<WebhooksSection initial={[hook()]} agents={AGENTS} />);
  const toggle = (): Element | null => view.container.querySelector('[role="switch"]');
  await click(toggle());
  expect(seen[0]).toEqual({ url: "/api/account/webhooks/w1", method: "PATCH", body: { enabled: false } });
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  ok = false;
  await click(toggle());
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  expect(page().getByText("Could not save. Please try again")).toBeTruthy();
});

test("a new webhook opens on the mention variant with any agent, and saves what was typed", async () => {
  const seen = server(() => Response.json({ webhook: hook({ id: "new", name: "Mine", agentScope: "any", handles: [], onLead: false }) }, { status: 201 }));
  render(<WebhooksSection initial={[]} agents={AGENTS} />);
  await click(page().getByText("Add webhook"));
  const radio = (label: string): HTMLInputElement => page().getByLabelText(label) as HTMLInputElement;
  expect(radio("Only when I mention my agent").checked).toBe(true);
  expect(radio("Any of my agents").checked).toBe(true);
  expect(radio("Every message I write").checked).toBe(false);
  expect(page().queryByText("Delete")).toBeNull();
  expect(page().getByText("Sent as “Authorization: Bearer <key>”. Copy both from your Grok Bot routine.")).toBeTruthy();

  await act(async () => {
    fireEvent.change(page().getByLabelText("Name"), { target: { value: "Mine" } });
    fireEvent.change(page().getByLabelText("POST to"), { target: { value: "https://hooks.example.com/r" } });
    fireEvent.change(page().getByLabelText(/^Key/), { target: { value: "k1" } });
  });
  await click(page().getByText("Save"));
  expect(seen[0]).toEqual({
    url: "/api/account/webhooks",
    method: "POST",
    body: {
      name: "Mine",
      url: "https://hooks.example.com/r",
      key: "k1",
      enabled: true,
      onMessage: true,
      messageMode: "mention",
      agentScope: "any",
      handles: [],
      onLead: false,
    },
  });
  // The window closed and the row is there.
  expect(page().queryByText("Save")).toBeNull();
  expect(page().getByText("Mine")).toBeTruthy();
});

test("editing lists my agents to tick, keeps the saved key unsent, and names a refusal", async () => {
  const seen = server(() => Response.json({ code: "no_agents" }, { status: 400 }));
  render(<WebhooksSection initial={[hook()]} agents={AGENTS} />);
  await click(page().getByText("Edit"));
  const grok = page().getByLabelText(/@grok/) as HTMLInputElement;
  expect(grok.checked).toBe(true);
  expect((page().getByLabelText(/@claude/) as HTMLInputElement).checked).toBe(false);
  await click(grok);
  await click(page().getByText("Save"));
  const body = seen[0]?.body as Record<string, unknown>;
  expect(seen[0]?.method).toBe("PATCH");
  expect(body.handles).toEqual([]);
  expect("key" in body).toBe(false);
  expect(page().getByText("Pick at least one agent")).toBeTruthy();
});

test("send test calls with the saved key by id and says what the address answered", async () => {
  let accept = true;
  const seen = server(() => Response.json(accept ? { ok: true, status: 200 } : { ok: false, status: 401, reason: "http_4xx" }));
  render(<WebhooksSection initial={[hook()]} agents={AGENTS} />);
  await click(page().getByText("Edit"));
  await click(page().getByText("Send test"));
  expect(seen[0]).toEqual({
    url: "/api/account/webhooks/test",
    method: "POST",
    body: { url: "https://hooks.example.com/routine/4f1c", id: "w1" },
  });
  expect(page().getByText("The address accepted the test call")).toBeTruthy();
  accept = false;
  await click(page().getByText("Send test"));
  expect(page().getByText(/The address did not accept the test call/)).toBeTruthy();
  expect(page().getByText(/The address answered 401/)).toBeTruthy();
});

test("delete asks once more, then removes the row", async () => {
  const seen = server(() => Response.json({ ok: true }));
  render(<WebhooksSection initial={[hook()]} agents={AGENTS} />);
  await click(page().getByText("Edit"));
  await click(page().getByText("Delete"));
  expect(seen).toHaveLength(0);
  await click(page().getByText("Delete for good?"));
  expect(seen[0]).toMatchObject({ url: "/api/account/webhooks/w1", method: "DELETE" });
  expect(page().queryByText("Grok Bot")).toBeNull();
});
