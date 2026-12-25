// What an instance is brought up from, next to the application: the example of its settings
// covers everything the application reads, and its own lock file follows package.json.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import * as config from "@/lib/config";

const APP = path.join(import.meta.dir, "..");

/** The settings of .env.example, with what `make up` and the server's address add to them. */
function exampleSettings(): Map<string, string> {
  const lines = readFileSync(path.join(APP, "../.env.example"), "utf8").split("\n");
  const settings = new Map<string, string>();
  for (const line of lines) {
    // Commented lines are offers, not settings: a server started from the file never sees them.
    const found = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (found?.[1] !== undefined) settings.set(found[1], found[2] ?? "");
  }
  for (const secret of ["BETTER_AUTH_SECRET", "ANALYTICS_SALT", "POSTGRES_PASSWORD", "S3_SECRET_ACCESS_KEY"]) {
    expect(settings.get(secret)).toBe("");
    settings.set(secret, "0".repeat(64));
  }
  // Read only with a domain for sites, where the file tells the operator to set it.
  settings.set("DOMAIN_TARGET_IP", "203.0.113.10");
  return settings;
}

describe("the example of an instance's settings", () => {
  test("satisfies everything the application reads", () => {
    const saved = { ...process.env };
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, Object.fromEntries(exampleSettings()), { NODE_ENV: "production" });
    try {
      const readers = Object.entries(config).filter(([name]) => /^get.*(Config|Url|Secret)$/.test(name));
      expect(readers.length).toBeGreaterThan(15);
      for (const [name, read] of readers) {
        if (typeof read === "function") expect(() => Reflect.apply(read, null, []), name).not.toThrow();
      }
      expect(config.mailEnabled()).toBe(false);
    } finally {
      for (const name of Object.keys(process.env)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  });
});

test("the lock file of the instance's image names the same packages as package.json", () => {
  const manifest: unknown = JSON.parse(readFileSync(path.join(APP, "package.json"), "utf8"));
  const lock = Bun.JSONC.parse(readFileSync(path.join(APP, "bun.lock"), "utf8"));
  const pick = (from: unknown): unknown[] =>
    ["dependencies", "devDependencies"].map((kind) => Reflect.get(Object(from), kind));
  const workspaces: unknown = Reflect.get(Object(lock), "workspaces");
  expect(pick(Reflect.get(Object(workspaces), ""))).toEqual(pick(manifest));
});
