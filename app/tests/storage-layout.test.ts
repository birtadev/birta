// How a version's files are laid out in storage, and the storage settings that
// decide where: the key/type mapping every publish path shares and
// the fail-fast contract of the S3 configuration.

import { expect, test } from "bun:test";

import { contentTypeFor, planUploads } from "../lib/s3";
import { getS3Config } from "../lib/config";

import { makeEnvHelpers } from "./helpers/env";

const enc = new TextEncoder();

// --- planUploads: the core key/type/filter mapping --------------------------

test("planUploads applies the key prefix, preserves nested paths, sets type", () => {
  const objects = planUploads(
    { "index.html": enc.encode("<h1>hi</h1>"), "assets/app.css": enc.encode("body{}") },
    "demo/current/",
  );

  expect(objects.map((o) => o.key).sort()).toEqual([
    "demo/current/assets/app.css",
    "demo/current/index.html",
  ]);
  const byKey = Object.fromEntries(objects.map((o) => [o.key, o]));
  expect(byKey["demo/current/index.html"].type).toBe("text/html; charset=utf-8");
  expect(byKey["demo/current/assets/app.css"].type).toBe("text/css; charset=utf-8");
  expect(new TextDecoder().decode(byKey["demo/current/index.html"].data)).toBe("<h1>hi</h1>");
});

test("planUploads drops directory entries", () => {
  const objects = planUploads(
    { "assets/": new Uint8Array(), "assets/app.js": enc.encode("x") },
    "demo/current/",
  );
  expect(objects.map((o) => o.key)).toEqual(["demo/current/assets/app.js"]);
});

test("planUploads on an entry set with no files yields nothing", () => {
  expect(planUploads({ "dir/": new Uint8Array() }, "demo/current/")).toEqual([]);
});

// --- contentTypeFor (re-exported from @/lib/validation) ----------------------

test("contentTypeFor maps known extensions, case-insensitively", () => {
  expect(contentTypeFor("index.html")).toBe("text/html; charset=utf-8");
  expect(contentTypeFor("INDEX.HTML")).toBe("text/html; charset=utf-8");
  expect(contentTypeFor("app.min.css")).toBe("text/css; charset=utf-8");
  expect(contentTypeFor("logo.svg")).toBe("image/svg+xml");
});

test("contentTypeFor falls back to octet-stream for unknown/extensionless paths", () => {
  expect(contentTypeFor("data.bin")).toBe("application/octet-stream");
  expect(contentTypeFor("noext")).toBe("application/octet-stream");
});

// --- env helpers -------------------------------------------------------------

// Everything the upload route reads directly: storage, base domain, validation
// limits, and the auth vars the guard needs.
const VALID_ENV: Record<string, string> = {
  S3_ENDPOINT: "http://minio:9000",
  S3_ACCESS_KEY: "k",
  S3_SECRET_KEY: "s",
  S3_BUCKET: "sites",
  S3_SOURCES_BUCKET: "sources",
  SITE_BASE_DOMAIN: "birta.orb.local",
  // The 401 path names the edition's brand in its "get a key" hint (config-driven).
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "SP Krou Tech",
  COMPANY_CONTACT_EMAIL: "hello@instance.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  MAX_FILE_BYTES: "26214400",
  MAX_FILE_COUNT: "2000",
  LOG_LEVEL: "error",
  APP_ENV: "development",
  BETTER_AUTH_SECRET: "test-secret-at-least-32-characters-long",
  AUTH_FIXED_OTP: "000000",
  AUTH_INVITE_LINK_TTL_SECONDS: "604800",
  BETTER_AUTH_URL: "http://localhost:3000",
  AUTH_TRUSTED_ORIGINS: "",
  AUTH_OTP_TTL_SECONDS: "600",
  AUTH_OTP_ALLOWED_ATTEMPTS: "5",
  AUTH_OTP_RESEND_WINDOW_SECONDS: "60",
  AUTH_OTP_RESEND_MAX: "1",
  AUTH_CLIENT_IP_HEADER: "x-forwarded-for",
  AUTH_SESSION_TTL_SECONDS: "31536000",
  AUTH_SESSION_UPDATE_AGE_SECONDS: "86400",
};
const ENV_KEYS = Object.keys(VALID_ENV);

const { applyEnv, restoreEnv } = makeEnvHelpers(ENV_KEYS);

// --- getS3Config: fail-fast contract ----------------------------------------

test("getS3Config throws when a required var is missing", () => {
  const saved = applyEnv({ ...VALID_ENV, S3_ENDPOINT: undefined });
  try {
    expect(() => getS3Config()).toThrow();
  } finally {
    restoreEnv(saved);
  }
});

test("getS3Config returns parsed settings when env is valid", () => {
  const saved = applyEnv(VALID_ENV);
  try {
    const cfg = getS3Config();
    expect(cfg.S3_BUCKET).toBe("sites");
    expect(cfg.S3_SOURCES_BUCKET).toBe("sources");
  } finally {
    restoreEnv(saved);
  }
});

