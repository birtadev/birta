// The first step on an instance. Every tool gets the same prompt that names this instance and
// leads to its guide in the site's section for instances.

import { afterAll, afterEach, expect, mock, test } from "bun:test";

import { CONNECT_TOOLS } from "@/lib/connect/tools";

import { borrowDom } from "./helpers/dom";
import * as linguiStandIn from "./helpers/lingui-macro";

mock.module("@lingui/react/macro", () => linguiStandIn);

const releaseDom = borrowDom("https://birta.example.com/files");

const { act, cleanup, fireEvent, render } = await import("@testing-library/react");
const { ConnectBlock } = await import("@/components/connect-block");
const { ConnectWindow } = await import("@/components/connect-window");

const MCP_URL = "https://birta.example.com/mcp";
const PROMPT = `Connect yourself to Birta at ${MCP_URL}. If you can't connect on your own, tell me exactly what to open and what to paste. The guide: https://birta.dev/docs/self-hosting`;

afterEach(cleanup);
afterAll(releaseDom);

test("each tool leads to its guide for instances, and none to a platform's directory", () => {
  const screen = render(<ConnectBlock mcpUrl={MCP_URL} />);

  for (const tool of CONNECT_TOOLS) {
    fireEvent.click(screen.getByRole("radio", { name: tool.label }));
    expect(screen.getByRole("link", { name: "How to connect" }).getAttribute("href")).toBe(
      `https://birta.dev/docs/self-hosting/${tool.slug}`,
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText(PROMPT)).toBeTruthy();
  }
});

/** The labels over the texts to copy, in order. */
function labels(screen: ReturnType<typeof render>): (string | null)[] {
  return [...screen.container.querySelectorAll("dt")].map((label) => label.textContent);
}

test("Claude Code and Codex get the whole installation first, with this instance's address", () => {
  const screen = render(<ConnectBlock mcpUrl={MCP_URL} />);

  fireEvent.click(screen.getByRole("radio", { name: "Claude Code" }));
  expect(labels(screen)).toEqual(["Install the plugin in your terminal", "Then paste this to Claude Code"]);
  expect(screen.container.querySelector("dd")?.textContent).toStartWith(
    `claude plugin marketplace add birtadev/plugins\nclaude plugin install birta-self-hosted@birta --config server_url=${MCP_URL}`,
  );

  fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
  expect(labels(screen)).toEqual(["Install the plugin in your terminal", "Then paste this to Codex"]);
  expect(screen.container.querySelector("dd")?.textContent).toStartWith(
    `codex plugin marketplace add birtadev/plugins\ncodex plugin add birta@birta\ncodex mcp add birta --url ${MCP_URL}\ncodex mcp login birta`,
  );

  fireEvent.click(screen.getByRole("radio", { name: "ChatGPT" }));
  expect(labels(screen)).toEqual(["Paste this to ChatGPT"]);
});

test("the menu's item opens the same block in a window", async () => {
  const screen = render(<ConnectWindow mcpUrl={MCP_URL} />);
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Connect your agent" }));
  expect(screen.getByRole("dialog", { name: "Connect your agent" }).textContent).toContain(PROMPT);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  // The window leaves once its closing transition is over, a tick after the click.
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});
