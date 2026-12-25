import { expect, test } from "bun:test";

import { markForCallbacks } from "@/lib/mcp/chat-client";

// The sign-in and consent screens draw a chat's own mark only when its registered
// callbacks prove who it is: a name or logo in the registration is self-claimed.

test("a client whose callbacks are all on the chat's own host wears its mark", () => {
  expect(markForCallbacks(["https://chatgpt.com/connector_platform_oauth_redirect"])).toBe("chatgpt");
  expect(markForCallbacks(["https://claude.ai/api/mcp/auth_callback"])).toBe("claude");
  expect(
    markForCallbacks(["https://chatgpt.com/a", "https://chat.openai.com/b"]),
  ).toBe("chatgpt");
});

test("one callback elsewhere withholds the mark, since a code could go there", () => {
  expect(markForCallbacks(["https://chatgpt.com/a", "https://evil.example/b"])).toBeNull();
  expect(markForCallbacks(["https://chatgpt.com.evil.example/a"])).toBeNull();
  expect(markForCallbacks(["http://chatgpt.com/a"])).toBeNull();
  expect(markForCallbacks([])).toBeNull();
});
