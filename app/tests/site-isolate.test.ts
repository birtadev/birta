// Our chrome on someone else's page must be out of the page's CSS reach: the markup in
// a closed declarative shadow root, the host's placement forced inline (lib/site/isolate.ts).

import { expect, test } from "bun:test";

import { isolatedTag } from "@/lib/site/isolate";

test("wraps the markup in a closed declarative shadow root", () => {
  const tag = isolatedTag("birta-x", ["position:fixed"], "<a>hi</a>");
  expect(tag).toStartWith('<birta-x style="');
  expect(tag).toContain('<template shadowrootmode="closed"><a>hi</a></template></birta-x>');
});

test("forces every host rule, the reset first and the caller's last", () => {
  const style = /style="([^"]*)"/.exec(isolatedTag("birta-x", ["display:inline", "top:0"], ""))?.[1] ?? "";
  const rules = style.split(";");
  expect(rules[0]).toBe("all:initial!important");
  expect(rules.every((rule) => rule.endsWith("!important"))).toBe(true);
  // The caller's display comes after the base one, so it is the one in force.
  expect(rules.lastIndexOf("display:inline!important")).toBeGreaterThan(rules.indexOf("display:block!important"));
  expect(rules.at(-1)).toBe("top:0!important");
});
