import { expect, test } from "bun:test";

import { checkDomainRecords, isPublicAddress, type DomainLookups } from "@/lib/domains/verify";

const TARGET = "203.0.113.10";

/** Lookups that answer with fixed addresses, or fail when given none. */
function lookups(authoritative: string[] | null, recursive: string[] | null): DomainLookups {
  const answer = (found: string[] | null) => (): Promise<string[]> =>
    found === null ? Promise.reject(new Error("ENOTFOUND")) : Promise.resolve(found);
  return { authoritative: answer(authoritative), recursive: answer(recursive) };
}

test("the zone's own answer decides, whatever a cached resolver still says", async () => {
  // The owner has just fixed the record: the zone answers with ours, the cache with the old one.
  const fresh = await checkDomainRecords("example.com", TARGET, lookups([TARGET], ["198.51.100.1"]));
  expect(fresh).toEqual({ verified: true, seen: [TARGET] });
});

test("our address among several still verifies", async () => {
  const both = await checkDomainRecords("example.com", TARGET, lookups(["198.51.100.1", TARGET], null));
  expect(both.verified).toBe(true);
});

test("a domain pointing elsewhere is not verified, and the address it gave is reported", async () => {
  const elsewhere = await checkDomainRecords("example.com", TARGET, lookups(["198.51.100.1"], [TARGET]));
  expect(elsewhere).toEqual({ verified: false, seen: ["198.51.100.1"] });
});

test("a zone that cannot be asked falls back to the recursive lookup", async () => {
  const fallback = await checkDomainRecords("example.com", TARGET, lookups(null, [TARGET]));
  expect(fallback).toEqual({ verified: true, seen: [TARGET] });
});

test("a domain nothing resolves is a normal not-yet, with nothing seen", async () => {
  const nothing = await checkDomainRecords("example.com", TARGET, lookups(null, null));
  expect(nothing).toEqual({ verified: false, seen: [] });
});

test("a name server at a loopback, private or link-local address is never asked", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1"]) {
    expect(isPublicAddress(address)).toBe(false);
  }
  expect(isPublicAddress("8.8.8.8")).toBe(true);
});
