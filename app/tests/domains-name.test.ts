import { expect, test } from "bun:test";

import { checkDomain, isPlatformDomain, normalizeDomain } from "@/lib/domains/name";

test("normalizeDomain trims and lowercases", () => {
  expect(normalizeDomain("  Example.COM  ")).toBe("example.com");
});

test("accepts a root domain and a subdomain", () => {
  expect(checkDomain("example.com").ok).toBe(true);
  expect(checkDomain("shop.example.com").ok).toBe(true);
  expect(checkDomain("a.co").ok).toBe(true);
});

test("rejects a bare label (no TLD)", () => {
  expect(checkDomain("localhost").ok).toBe(false);
});

test("rejects an empty string", () => {
  expect(checkDomain("").ok).toBe(false);
});

test("rejects a label with a leading or trailing hyphen", () => {
  expect(checkDomain("-example.com").ok).toBe(false);
  expect(checkDomain("example-.com").ok).toBe(false);
});

test("rejects uppercase (caller must normalize first)", () => {
  expect(checkDomain("Example.com").ok).toBe(false);
});

test("rejects spaces and illegal characters", () => {
  expect(checkDomain("exa mple.com").ok).toBe(false);
  expect(checkDomain("exa_mple.com").ok).toBe(false);
});

test("rejects an all-numeric TLD (an IP address is not a domain)", () => {
  expect(checkDomain("203.0.113.10").ok).toBe(false);
});

test("rejects a domain longer than 253 characters", () => {
  // Four valid 63-char labels + ".com" = 259 chars: each label is legal, only the
  // total length cap rejects it.
  const long = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.com`;
  expect(long.length).toBeGreaterThan(253);
  expect(checkDomain(long).ok).toBe(false);
});

test("rejects a label longer than 63 characters", () => {
  expect(checkDomain(`${"a".repeat(64)}.com`).ok).toBe(false);
});

test("isPlatformDomain matches the base domain and its subdomains only", () => {
  expect(isPlatformDomain("pages.example", "pages.example")).toBe(true);
  expect(isPlatformDomain("demo.pages.example", "pages.example")).toBe(true);
  expect(isPlatformDomain("example.com", "pages.example")).toBe(false);
  // A suffix that is not on a label boundary must not match.
  expect(isPlatformDomain("notpages.example", "pages.example")).toBe(false);
});
