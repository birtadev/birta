// The diagram script is read from the package store at request time: a
// change to the store's layout must fail here, not as a 500 on a published page.

import { describe, expect, test } from "bun:test";

import { diagramScriptSource } from "@/lib/documents/page-script";

describe("diagram script", () => {
  test("holds the drawing library and the page's own script", () => {
    const source = diagramScriptSource();
    expect(source).toContain("mermaid");
    expect(source).toContain('securityLevel: "strict"');
    expect(source).toContain("const SETTINGS = ");
  });
});
