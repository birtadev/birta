import { randomUUID } from "node:crypto";

import { expect, test } from "bun:test";

import {
  buildVersionAddress,
  decodeVersionTail,
  encodeVersionTail,
  isLegacyVersionLabel,
  isVersionAddress,
  parseVersionAddress,
  versionAddressLabel,
  VERSION_TAIL_LENGTH,
} from "../lib/projects/version-address";

// The DNS limit the whole label has to fit inside.
const MAX_LABEL = 63;

test("a token round-trips through the tail unchanged", () => {
  const tokens = [
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "0f8fad5b-d9cb-469f-a165-70867728950e",
    randomUUID(),
    randomUUID(),
  ];
  for (const token of tokens) {
    const tail = encodeVersionTail(token);
    expect(tail).toHaveLength(VERSION_TAIL_LENGTH);
    expect(decodeVersionTail(tail)).toBe(token);
  }
});

test("the tail spells no i, l, o or u — the symbols a reader would misread", () => {
  // Every five-bit value has to appear for this to mean anything, so both extremes
  // plus a spread of random tokens are checked together.
  const spelled = new Set<string>();
  for (const token of ["00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff"]) {
    for (const symbol of encodeVersionTail(token)) spelled.add(symbol);
  }
  for (let i = 0; i < 200; i++) {
    for (const symbol of encodeVersionTail(randomUUID())) spelled.add(symbol);
  }
  expect(spelled.size).toBe(32);
  for (const banned of ["i", "l", "o", "u"]) expect(spelled.has(banned)).toBe(false);
});

test("a tail that is not one decodes to nothing", () => {
  const tail = encodeVersionTail("0f8fad5b-d9cb-469f-a165-70867728950e");
  // Wrong length, either way.
  expect(decodeVersionTail(tail.slice(1))).toBeNull();
  expect(decodeVersionTail(`${tail}0`)).toBeNull();
  // Symbols outside the alphabet, including the ones Crockford would forgive: reading
  // "l" as "1" would give one version two addresses, and two guests where there is one.
  for (const banned of ["i", "l", "o", "u", "-", "A"]) {
    expect(decodeVersionTail(`${banned}${tail.slice(1)}`)).toBeNull();
  }
  // 26 symbols can spell 130 bits, but a token is 128: anything above that is not a
  // spelling of any token and must not decode to one.
  expect(decodeVersionTail("z".repeat(VERSION_TAIL_LENGTH))).toBeNull();
  expect(decodeVersionTail(`8${tail.slice(1)}`)).toBeNull();
});

test("encoding refuses a value that is not a stored token", () => {
  expect(() => encodeVersionTail("tok-p1-1")).toThrow();
  expect(() => encodeVersionTail("")).toThrow();
});

// --- the version's own address -------------------------------------

test("the address is the version's identifier alone on the base domain", () => {
  const token = "0f8fad5b-d9cb-469f-a165-70867728950e";
  expect(versionAddressLabel(token)).toBe(token);
  expect(buildVersionAddress(token, "pages.example")).toBe(`${token}.pages.example`);
  // No project address, no number and no double hyphen in it.
  expect(versionAddressLabel(token)).not.toContain("--");
  expect(versionAddressLabel(token).length).toBeLessThanOrEqual(MAX_LABEL);
});

test("the same version always spells the same address", () => {
  const token = randomUUID();
  // Recomputed rather than reused: nothing about the label may depend on when it was
  // asked for, which surface asked, or what has been published since.
  expect(versionAddressLabel(token)).toBe(versionAddressLabel(token));
});

test("building an address refuses a value that is not a stored token", () => {
  // A row without a token is a broken invariant; an address built from half a value
  // would open onto nothing while looking fine.
  expect(() => versionAddressLabel("tok-p1-1")).toThrow();
  expect(() => buildVersionAddress("", "pages.example")).toThrow();
});

test("a label is read back to its token, whatever its letter case", () => {
  const token = randomUUID();
  expect(parseVersionAddress(versionAddressLabel(token))).toEqual({ token });
  // A hostname is case-insensitive, and the token is stored lower.
  expect(parseVersionAddress(token.toUpperCase())).toEqual({ token });
});

test("anything that is not a version address is recognised as none", () => {
  const token = randomUUID();
  const tail = encodeVersionTail(token);
  for (const label of [
    "cake-shop",
    // The readable form this replaced: it opens nothing now.
    `cake-shop-v12--${tail}`,
    `cake-shop--${tail}`,
    // A token cut short, or with something around it.
    token.slice(1),
    `${token}x`,
    `x${token}`,
    token.replace(/-/g, ""),
    "",
  ]) {
    expect(isVersionAddress(label)).toBe(false);
  }
  expect(isVersionAddress(versionAddressLabel(randomUUID()))).toBe(true);
});

test("a label of the old readable shape is recognised as one, and nothing else is", () => {
  // The preview route answers these with "nothing here" rather than reading them as a
  // project's address.
  const tail = encodeVersionTail(randomUUID());
  expect(isLegacyVersionLabel(`cake-shop-v12--${tail}`)).toBe(true);
  expect(isLegacyVersionLabel(`cake-shop--${tail}`)).toBe(true);
  expect(isLegacyVersionLabel(versionAddressLabel(randomUUID()))).toBe(false);
  expect(isLegacyVersionLabel("cake-shop")).toBe(false);
});
