import { expect, test } from "bun:test";

import { clientIp, dayKey, isLikelyBot, shiftDay, visitorHash } from "@/lib/analytics/visitor";

const SALT = "test-salt-at-least-thirty-two-chars-long";

// --- dayKey: the service-timezone day boundary --------------------------------

test("dayKey returns the calendar day in the given timezone", () => {
  const instant = new Date("2026-06-16T23:30:00Z");
  expect(dayKey(instant, "UTC")).toBe("2026-06-16");
  // +9h pushes 23:30Z into the next calendar day.
  expect(dayKey(instant, "Asia/Tokyo")).toBe("2026-06-17");
});

test("dayKey rolls back across a negative offset", () => {
  // 02:00Z is the previous evening in New York (UTC-4 in June).
  expect(dayKey(new Date("2026-06-16T02:00:00Z"), "America/New_York")).toBe("2026-06-15");
});

// --- shiftDay: walking the reporting range ------------------------------------

test("shiftDay moves whole days and crosses month/year boundaries", () => {
  expect(shiftDay("2026-06-16", -1)).toBe("2026-06-15");
  expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
  expect(shiftDay("2026-06-16", 0)).toBe("2026-06-16");
});

// --- visitorHash: anonymous, daily-rotating, project-scoped -------------------

test("visitorHash is stable for the same visitor on the same day", () => {
  const a = visitorHash("1.2.3.4", "UA", "2026-06-16", "demo", SALT);
  const b = visitorHash("1.2.3.4", "UA", "2026-06-16", "demo", SALT);
  expect(a).toBe(b);
  expect(a).toMatch(/^[0-9a-f]{64}$/);
});

test("visitorHash rotates by day and is scoped per project", () => {
  const base = visitorHash("1.2.3.4", "UA", "2026-06-16", "demo", SALT);
  expect(visitorHash("1.2.3.4", "UA", "2026-06-17", "demo", SALT)).not.toBe(base);
  expect(visitorHash("1.2.3.4", "UA", "2026-06-16", "other", SALT)).not.toBe(base);
  expect(visitorHash("9.9.9.9", "UA", "2026-06-16", "demo", SALT)).not.toBe(base);
});

// --- isLikelyBot: skip the obvious crawlers -----------------------------------

test("isLikelyBot flags crawlers and empty agents, not real browsers", () => {
  expect(isLikelyBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
  expect(isLikelyBot("curl/8.4.0")).toBe(true);
  expect(isLikelyBot("")).toBe(true);
  expect(
    isLikelyBot(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Safari/605.1.15",
    ),
  ).toBe(false);
});

// --- clientIp: the one header the server in front sets -------------------------

test("clientIp reads only the configured header, its left-most entry", () => {
  const before = process.env.AUTH_CLIENT_IP_HEADER;
  process.env.AUTH_CLIENT_IP_HEADER = "x-forwarded-for";
  try {
    const forwarded = new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" } });
    expect(clientIp(forwarded)).toBe("1.2.3.4");
    // A header a caller can write itself never chooses the bucket.
    const forged = new Request("http://x", {
      headers: { "fly-client-ip": "7.7.7.7", "x-real-ip": "9.9.9.9", "x-forwarded-for": "1.2.3.4" },
    });
    expect(clientIp(forged)).toBe("1.2.3.4");
    expect(clientIp(new Request("http://x", { headers: { "x-real-ip": "9.9.9.9" } }))).toBe("unknown");
    process.env.AUTH_CLIENT_IP_HEADER = "x-visitor-address";
    expect(clientIp(new Request("http://x", { headers: { "x-visitor-address": "4.4.4.4" } }))).toBe("4.4.4.4");
  } finally {
    if (before === undefined) delete process.env.AUTH_CLIENT_IP_HEADER;
    else process.env.AUTH_CLIENT_IP_HEADER = before;
  }
});
