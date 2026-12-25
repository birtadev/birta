import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";

import { makeEnvHelpers } from "./helpers/env";

// The boot check starts the digest sweep, which reads its timings out of the
// environment. The app is built for two runtimes — the Node server and
// the edge bundle the language middleware lives in — and the edge one has no
// filesystem: a boot check that reaches for the Node-only modules there takes down
// every request with "Native module not found: node:fs".

// The digest timings are what the boot check reads. Zero sweep seconds is "off", which
// is what a test process must run on: nothing should start a timer that mails people
// because a suite imported a module.
// With them, everything a server cannot run without: the settings that have no default.
const BOOT_ENV = {
  NOTIFICATION_WINDOW_SECONDS: "900",
  NOTIFICATION_SWEEP_SECONDS: "0",
  NODE_ENV: "test",
  DATABASE_URL: "postgres://birta:secret@db:5432/birta",
  S3_ENDPOINT: "http://storage:7070",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  BETTER_AUTH_URL: "https://instance.example",
  BETTER_AUTH_SECRET: "a-secret-of-at-least-thirty-two-characters",
  ANALYTICS_SALT: "a-salt-of-at-least-thirty-two-characters!",
};
const { applyEnv, restoreEnv } = makeEnvHelpers(Object.keys(BOOT_ENV));

let starts = 0;
// Snapshotted BEFORE anything is mocked: mock.module is global to the whole run, so the
// real module has to go back afterwards, and the namespace object follows the mock once
// one is installed — so the real exports are copied out here.
const realPoller = await import("../lib/notifications/poller");
const realExports = { ...realPoller };

const { register } = await import("../instrumentation");

let saved: string | undefined;
let savedEnv: Map<string, string | undefined>;
beforeEach(() => {
  saved = process.env.NEXT_RUNTIME;
  savedEnv = applyEnv(BOOT_ENV);
  starts = 0;
  // Counts the reach for the Node-only sweep — what this guards against is the reach,
  // not its result.
  mock.module("../lib/notifications/poller", () => ({
    ...realExports,
    startDigestSweep: (): ReturnType<typeof realPoller.startDigestSweep> => {
      starts += 1;
      return realExports.startDigestSweep();
    },
  }));
});
afterEach(() => {
  mock.module("../lib/notifications/poller", () => realExports);
  restoreEnv(savedEnv);
  if (saved === undefined) delete process.env.NEXT_RUNTIME;
  else process.env.NEXT_RUNTIME = saved;
});

test("the boot check starts the digest sweep on the Node server", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  await register();
  expect(starts).toBe(1);
});

test("the boot check never touches the filesystem in the edge runtime", async () => {
  process.env.NEXT_RUNTIME = "edge";
  await register();
  expect(starts).toBe(0);
});

test("a runtime that names itself nothing is treated as the edge one", async () => {
  // Only the Node server is known to have a filesystem; anything else stands down
  // rather than finding out per request.
  delete process.env.NEXT_RUNTIME;
  await register();
  expect(starts).toBe(0);
});

// Notifications have no request that would reveal a wrong setting: a window that
// cannot be timed simply means nothing is ever sent, quietly and for ever.
test("a stack with a digest window that is not a number does not boot", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  applyEnv({ NOTIFICATION_WINDOW_SECONDS: "soon" });
  await expect(register()).rejects.toThrow(/NOTIFICATION_WINDOW_SECONDS/);
});

// Zero is the off switch, so a value left blank must not read as one: a deployment
// with an empty variable would stop sending notifications for good, silently.
test("a blank sweep interval is refused rather than read as switched off", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  applyEnv({ NOTIFICATION_SWEEP_SECONDS: "" });
  await expect(register()).rejects.toThrow(/NOTIFICATION_SWEEP_SECONDS/);
});

test("the background pass stays off where the stack switched it off", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  await register();
  const { stopDigestSweep } = await import("../lib/notifications/poller");
  // Nothing to stop: a started pass would return true here and outlive the suite.
  expect(stopDigestSweep()).toBe(false);
});

test("a server missing a setting that has no default stops at startup and names it", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  delete process.env.BETTER_AUTH_SECRET;
  delete process.env.DATABASE_URL;
  let said = "";
  try {
    await register();
  } catch (error: unknown) {
    said = error instanceof Error ? error.message : "";
  }
  expect(said).toContain("BETTER_AUTH_SECRET");
  expect(said).toContain("DATABASE_URL");
  expect(starts).toBe(0);
});

test("a server with a domain for sites also needs the address its domains point at", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  const saved = { sites: process.env.SITE_BASE_DOMAIN, ip: process.env.DOMAIN_TARGET_IP };
  process.env.SITE_BASE_DOMAIN = "pages.example";
  delete process.env.DOMAIN_TARGET_IP;
  try {
    await expect(register()).rejects.toThrow(/DOMAIN_TARGET_IP/);
  } finally {
    if (saved.sites === undefined) delete process.env.SITE_BASE_DOMAIN;
    else process.env.SITE_BASE_DOMAIN = saved.sites;
    if (saved.ip !== undefined) process.env.DOMAIN_TARGET_IP = saved.ip;
  }
});

test("a running deployment with a wrong setting says which and ends, even when it is the log level", async () => {
  process.env.NEXT_RUNTIME = "nodejs";
  const saved = { mode: process.env.NODE_ENV, level: process.env.LOG_LEVEL };
  const said: string[] = [];
  const exit = spyOn(process, "exit").mockImplementation(() => {
    throw new Error("exit");
  });
  const write = spyOn(process.stderr, "write").mockImplementation((chunk) => {
    said.push(String(chunk));
    return true;
  });
  Reflect.set(process.env, "NODE_ENV", "production");
  process.env.LOG_LEVEL = "verbose";
  try {
    await expect(register()).rejects.toThrow("exit");
    expect(exit).toHaveBeenCalledWith(1);
  } finally {
    exit.mockRestore();
    write.mockRestore();
    Reflect.set(process.env, "NODE_ENV", saved.mode);
    if (saved.level === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = saved.level;
  }
  expect(said.join("")).toContain("LOG_LEVEL");
  expect(starts).toBe(0);
});
