// PERF-025: copying where phones refuse the Clipboard API. A hidden textarea and
// `execCommand("copy")` go first, inside the click; the Clipboard API is the second
// try; only when both fail does the caller hear "not copied".

import { afterAll, afterEach, expect, test } from "bun:test";

import { borrowDom } from "./helpers/dom";

const releaseDom = borrowDom("https://instance.example/docs/chatgpt");

const { copyText, selectTextOf } = await import("@/lib/clipboard");

const realClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
// happy-dom has no execCommand at all; each test installs its own and takes it away.
const realExec = Object.getOwnPropertyDescriptor(document, "execCommand");

/** Stand in for the Clipboard API: absent, refusing or accepting. */
function clipboard(mode: "absent" | "refuse" | "accept", written: string[] = []): void {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value:
      mode === "absent"
        ? undefined
        : {
            writeText: async (value: string): Promise<void> => {
              if (mode === "refuse") throw new Error("denied");
              written.push(value);
            },
          },
  });
}

/** Stand in for the legacy copy command, recording what was selected when it ran. */
function legacyCopy(result: boolean, seen: string[] = []): void {
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: (command: string): boolean => {
      const area = document.querySelector("textarea");
      if (command === "copy" && area !== null) seen.push(area.value);
      return result;
    },
  });
}

afterEach(() => {
  if (realExec !== undefined) Object.defineProperty(document, "execCommand", realExec);
  else Reflect.deleteProperty(document, "execCommand");
  if (realClipboard !== undefined) Object.defineProperty(navigator, "clipboard", realClipboard);
});

afterAll(() => {
  releaseDom();
});

test("the Clipboard API is used when it works", async () => {
  const written: string[] = [];
  clipboard("accept", written);
  legacyCopy(false);
  expect(await copyText("https://instance.example/mcp")).toBe(true);
  expect(written).toEqual(["https://instance.example/mcp"]);
});

test("the copy command runs first, inside the click, and the API is not needed then", async () => {
  // WebKit stops counting the click once a promise has been awaited, so the command
  // could not be the fallback after the API refused (PERF-025 review).
  const written: string[] = [];
  const seen: string[] = [];
  clipboard("accept", written);
  legacyCopy(true, seen);
  expect(await copyText("prompt")).toBe(true);
  expect(seen).toEqual(["prompt"]);
  expect(written).toEqual([]);
});

test("a refused Clipboard API after a working command still counts as copied", async () => {
  const seen: string[] = [];
  clipboard("refuse");
  legacyCopy(true, seen);
  expect(await copyText("https://instance.example/mcp")).toBe(true);
  expect(seen).toEqual(["https://instance.example/mcp"]);
  // The helper's textarea is gone again.
  expect(document.querySelector("textarea")).toBeNull();
});

test("a browser without the Clipboard API copies through the command", async () => {
  const seen: string[] = [];
  clipboard("absent");
  legacyCopy(true, seen);
  expect(await copyText("prompt")).toBe(true);
  expect(seen).toEqual(["prompt"]);
});

test("a browser with neither way copies nothing and says so, without throwing", async () => {
  clipboard("absent");
  Reflect.deleteProperty(document, "execCommand");
  expect(await copyText("prompt")).toBe(false);
});

test("when both ways fail the caller is told", async () => {
  clipboard("refuse");
  legacyCopy(false);
  expect(await copyText("prompt")).toBe(false);
});

test("an element's text can be selected for the visitor's own Copy", () => {
  const code = document.createElement("code");
  code.textContent = "https://instance.example/mcp";
  document.body.appendChild(code);
  selectTextOf(code);
  expect(window.getSelection()?.toString()).toBe("https://instance.example/mcp");
  code.remove();
});
