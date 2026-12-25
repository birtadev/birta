// The panel's page around a framed site: what its script does with the
// frame's messages — the proof only to the page that names the key, the bar only under
// the site's root.

import { describe, expect, test } from "bun:test";

import { framePage } from "@/lib/site/frame-page";

const ROOT = "/s/cake";
const KEY_ROOT = "/s/cake/~k";

interface Harness {
  // Deliver a message as if posted by the frame (or by someone else).
  post: (data: unknown, fromFrame?: boolean) => void;
  sentToFrame: unknown[];
  bar: string[];
  title: () => string;
}

/** Run the panel page's inline script against stand-ins for the browser it needs. */
async function harness(): Promise<Harness> {
  const html = await framePage("Cake", ROOT, KEY_ROOT, "/", "the-proof").text();
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (script === undefined) throw new Error("expected the panel page's script");
  const sentToFrame: unknown[] = [];
  const bar: string[] = [];
  const doc = { title: "Cake", getElementById: () => frame };
  const frame = { contentWindow: { postMessage: (data: unknown) => sentToFrame.push(data) } };
  let listener: ((e: { source: unknown; data: unknown }) => void) | null = null;
  const run = new Function(
    "document", "addEventListener", "history", "location", "sessionStorage",
    script,
  );
  run(
    doc,
    (_type: string, fn: (e: { source: unknown; data: unknown }) => void) => {
      listener = fn;
    },
    { state: null, replaceState: (_s: unknown, _t: string, url: string) => bar.push(url) },
    { href: "http://panel.test/s/cake/", origin: "http://panel.test", reload: () => undefined },
    { getItem: () => null, setItem: () => undefined },
  );
  return {
    post: (data, fromFrame = true) => listener?.({ source: fromFrame ? frame.contentWindow : {}, data }),
    sentToFrame,
    bar,
    title: () => doc.title,
  };
}

describe("the panel's page around a framed site", () => {
  test("hands the proof only to a frame that names its key", async () => {
    const h = await harness();
    h.post({ birta: "proof?" });
    h.post({ birta: "proof?", root: "/s/cake/~other" });
    h.post({ birta: "proof?", root: KEY_ROOT }, false);
    expect(h.sentToFrame).toEqual([]);
    h.post({ birta: "proof?", root: KEY_ROOT });
    expect(h.sentToFrame).toEqual([{ birta: "proof", proof: "the-proof" }]);
  });

  test("puts the frame's page into the bar only under the site's root", async () => {
    const h = await harness();
    h.post({ birta: "page", root: KEY_ROOT, path: "/menu/?a=1#b", title: "Menu" });
    expect(h.bar).toEqual(["/s/cake/menu/?a=1#b"]);
    expect(h.title()).toBe("Menu");
    for (const path of ["/../../settings", "/%2e%2e/app", "menu/"]) {
      h.post({ birta: "page", root: KEY_ROOT, path, title: "Bad" });
    }
    // A page that does not know the key cannot move the bar either.
    h.post({ birta: "page", path: "/menu/", title: "Bad" });
    expect(h.bar).toEqual(["/s/cake/menu/?a=1#b"]);
    expect(h.title()).toBe("Menu");
  });
});
