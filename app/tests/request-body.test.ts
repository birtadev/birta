// The shared body reader: what it accepts, and how it refuses.
//
// Both surfaces that take a body from outside — lead intake and the review widget —
// map its outcome to their own wording, so the branches themselves are checked once,
// here, rather than twice through two different vocabularies.

import { describe, expect, test } from "bun:test";

import { readBoundedJson } from "@/lib/request-body";

/** A POST carrying exactly these bytes, with no content-length declared. */
function chunked(body: string): Request {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    },
  });
  return new Request("https://x.pages.example/_review/threads", {
    method: "POST",
    body: stream,
    // Node's fetch requires this for a stream body; it is not the ceiling.
    duplex: "half",
  } as RequestInit);
}

describe("what comes back", () => {
  test("a JSON object arrives as itself", async () => {
    const answer = await readBoundedJson(chunked('{"body":"Shorter, please"}'), 1000);
    expect(answer).toEqual({ kind: "ok", value: { body: "Shorter, please" } });
  });

  test("a body that is not JSON is unreadable, not a crash", async () => {
    // What a truncated upload or a proxy that rewrites bodies produces; the caller
    // turns it into its own refusal, so this must never reach a 500.
    for (const bad of ["{", "", "not json at all", '{"body":]']) {
      expect(await readBoundedJson(chunked(bad), 1000)).toEqual({ kind: "unreadable" });
    }
  });

  test("a request with no body at all is unreadable", async () => {
    const req = new Request("https://x.pages.example/_review/threads", { method: "POST" });
    expect(await readBoundedJson(req, 1000)).toEqual({ kind: "unreadable" });
  });
});

describe("the ceiling", () => {
  test("a declared length past the ceiling is refused before a byte is read", async () => {
    const req = new Request("https://x.pages.example/_review/threads", {
      method: "POST",
      headers: { "content-length": "5000" },
      body: "x".repeat(5000),
    });
    expect(await readBoundedJson(req, 100)).toEqual({ kind: "too-large" });
  });

  test("an undeclared body past the ceiling is refused while it is still arriving", async () => {
    // The declared length is the sender's claim and a chunked body carries none, so
    // the ceiling has to bound what is actually buffered.
    const answer = await readBoundedJson(chunked(JSON.stringify({ body: "x".repeat(500) })), 100);
    expect(answer).toEqual({ kind: "too-large" });
  });

  test("a body exactly at the ceiling still arrives", async () => {
    const payload = JSON.stringify({ body: "ok" });
    expect(await readBoundedJson(chunked(payload), payload.length)).toEqual({
      kind: "ok",
      value: { body: "ok" },
    });
  });
});
