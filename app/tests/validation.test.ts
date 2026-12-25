import { expect, test } from "bun:test";

import {
  ALLOWED_SERVED_EXTENSIONS,
  ALLOWED_SOURCE_EXTENSIONS,
  contentTypeFor,
  DEFAULT_LIMITS,
  entryPointIn,
  extensionOf,
  isMarkdownPath,
  isTextPath,
  isIgnored,
  needsExternalBuild,
  parseSiteRoot,
  siteRootPrefix,
  validatePackage,
  type Limits,
  type ValidationResult,
} from "@/lib/validation";

const enc = new TextEncoder();
const f = (s: string): Uint8Array => enc.encode(s);
/** A Uint8Array of exactly `n` bytes, for size-limit tests. */
const bytes = (n: number): Uint8Array => new Uint8Array(n);

/** A package published with a separate build: the site lives in dist/, the rest is sources. */
const built = (
  entries: Record<string, Uint8Array>,
  limits: Limits = DEFAULT_LIMITS,
): ValidationResult => validatePackage(entries, limits, "dist");

/** A package published as one set: it is both the site and its own sources. */
const oneSet = (
  entries: Record<string, Uint8Array>,
  limits: Limits = DEFAULT_LIMITS,
): ValidationResult => validatePackage(entries, limits, "");

const codes = (result: ValidationResult): string[] => result.blocking.map((v) => v.code).sort();

const message = (result: ValidationResult, code: string): string =>
  result.blocking.find((v) => v.code === code)?.message ?? "";

// --- content-types ----------------------------------------------------------

test("extensionOf and contentTypeFor are case-insensitive with octet fallback", () => {
  expect(extensionOf("LOGO.SVG")).toBe("svg");
  expect(contentTypeFor("index.html")).toBe("text/html; charset=utf-8");
  expect(contentTypeFor("data.bin")).toBe("application/octet-stream");
});

test("extensionOf reads the base name, so nested extensionless files match", () => {
  expect(extensionOf("src/Dockerfile")).toBe("dockerfile");
  expect(extensionOf("Dockerfile")).toBe("dockerfile");
  expect(extensionOf("a/b/.gitignore")).toBe("gitignore");
  expect(extensionOf("assets/app.min.css")).toBe("css");
});

test("served allow-list is web-only; source allow-list adds project types but no binaries", () => {
  expect(ALLOWED_SERVED_EXTENSIONS.has("html")).toBe(true);
  expect(ALLOWED_SERVED_EXTENSIONS.has("ts")).toBe(false); // .ts is not servable
  expect(ALLOWED_SERVED_EXTENSIONS.has("exe")).toBe(false);
  expect(ALLOWED_SERVED_EXTENSIONS.has("zip")).toBe(true); // archives are served as downloads
  expect(contentTypeFor("bundle.zip")).toBe("application/zip");
  expect(isTextPath("bundle.zip")).toBe(false);

  expect(ALLOWED_SOURCE_EXTENSIONS.has("ts")).toBe(true); // .ts is a valid source
  expect(ALLOWED_SOURCE_EXTENSIONS.has("md")).toBe(true);
  expect(ALLOWED_SOURCE_EXTENSIONS.has("html")).toBe(true); // served types are valid sources too
  expect(ALLOWED_SOURCE_EXTENSIONS.has("exe")).toBe(false); // binaries never allowed
  expect(ALLOWED_SOURCE_EXTENSIONS.has("dll")).toBe(false);
});

// --- the declared site root --------------------------------------------------

test("parseSiteRoot canonicalises the package root and a build folder", () => {
  expect(parseSiteRoot("")).toEqual({ ok: true, siteRoot: "" });
  expect(parseSiteRoot(".")).toEqual({ ok: true, siteRoot: "" });
  expect(parseSiteRoot("./")).toEqual({ ok: true, siteRoot: "" });
  expect(parseSiteRoot("  ")).toEqual({ ok: true, siteRoot: "" });
  expect(parseSiteRoot("dist")).toEqual({ ok: true, siteRoot: "dist" });
  expect(parseSiteRoot("./dist/")).toEqual({ ok: true, siteRoot: "dist" });
  expect(parseSiteRoot(" packages/web/dist ")).toEqual({ ok: true, siteRoot: "packages/web/dist" });
});

test("parseSiteRoot refuses paths that escape or aren't relative", () => {
  expect(parseSiteRoot("../dist").ok).toBe(false);
  expect(parseSiteRoot("/var/www").ok).toBe(false);
  expect(parseSiteRoot("dist\\web").ok).toBe(false);
  expect(parseSiteRoot("C:/dist").ok).toBe(false);
  expect(parseSiteRoot("dist/./web").ok).toBe(false);
  expect(parseSiteRoot("dist//web").ok).toBe(false);
  expect(parseSiteRoot("dist\0")).toEqual({ ok: false, reason: "path contains a null byte" });
});

test("needsExternalBuild is exactly 'the site sits somewhere else in the package'", () => {
  expect(needsExternalBuild("")).toBe(false);
  expect(needsExternalBuild("dist")).toBe(true);
  expect(needsExternalBuild("packages/web/build")).toBe(true);
  expect(siteRootPrefix("")).toBe("");
  expect(siteRootPrefix("dist")).toBe("dist/");
});

// --- happy path: a declared build folder ------------------------------------

test("declared build folder: site served (prefix stripped), the rest archived, no warnings", () => {
  const result = built({
    "dist/index.html": f("<h1>hi</h1>"),
    "dist/assets/app.css": f("body{}"),
    "src/main.ts": f("export {}"),
    "package.json": f("{}"),
  });

  expect(result.blocking).toEqual([]);
  expect(result.dropped).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["assets/app.css", "index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["package.json", "src/main.ts"]);
});

test("package made only of a build is valid", () => {
  const result = built({ "dist/index.html": f("x") });
  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.sources)).toEqual(["dist/index.html"]);
});

test("any folder can be the site root, and dist beside it is then ordinary sources", () => {
  const result = validatePackage(
    {
      "build/index.html": f("<h1>hi</h1>"),
      "dist/index.html": f("<h1>stale</h1>"),
      "dist/notes.md": f("old"),
    },
    DEFAULT_LIMITS,
    "build",
  );

  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable)).toEqual(["index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["dist/index.html", "dist/notes.md"]);
});

test("a nested site root works the same way", () => {
  const result = validatePackage(
    { "packages/web/dist/index.html": f("x"), "packages/web/src/app.tsx": f("y") },
    DEFAULT_LIMITS,
    "packages/web/dist",
  );

  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable)).toEqual(["index.html"]);
  expect(Object.keys(result.sources)).toEqual(["packages/web/src/app.tsx"]);
});

// --- happy path: the package is the site ------------------------------------

test("no site root: every file is both served and archived, counted once", () => {
  const limits: Limits = { ...DEFAULT_LIMITS, maxFileCount: 2 };
  const result = oneSet({ "index.html": f("<h1>hi</h1>"), "assets/app.css": f("body{}") }, limits);

  expect(result.blocking).toEqual([]);
  expect(result.dropped).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["assets/app.css", "index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["assets/app.css", "index.html"]);
});

test("no site root: a dist folder inside the package is just ordinary site files", () => {
  const result = oneSet({ "index.html": f("x"), "dist/index.html": f("y") });

  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["dist/index.html", "index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["dist/index.html", "index.html"]);
});

test("no site root: project source types are dropped with a warning, the site still publishes", () => {
  const result = oneSet({ "index.html": f("x"), "app.tsx": f("y"), "config.yml": f("z") });

  expect(result.blocking).toEqual([]);
  expect(result.dropped.map((d) => d.path).sort()).toEqual(["app.tsx", "config.yml"]);
  expect(Object.keys(result.servable)).toEqual(["index.html"]);
  expect(Object.keys(result.sources)).toEqual(["index.html"]);
});

// --- markdown documents --------------------------------------------

test("markdown documents are site files, whatever the case of their extension", () => {
  const result = oneSet({
    "index.html": f("x"),
    "notes/plan.md": f("# Plan"),
    "README.MD": f("# Read me"),
    "contract.Markdown": f("text"),
  });
  expect(result.blocking).toEqual([]);
  expect(result.dropped).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual([
    "README.MD",
    "contract.Markdown",
    "index.html",
    "notes/plan.md",
  ]);
  expect(isMarkdownPath("README.MD")).toBe(true);
  expect(isMarkdownPath("a/b.markdown")).toBe(true);
  expect(isMarkdownPath("a.mdx")).toBe(false);
  expect(contentTypeFor("a.md")).toBe("text/markdown; charset=utf-8");
});

test("a site of markdown documents and images is complete with index.md as its start page", () => {
  const result = oneSet({ "index.md": f("# Home"), "img/photo.png": bytes(3), "notes.md": f("x") });
  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["img/photo.png", "index.md", "notes.md"]);
});

test("the start page name is compared as written: INDEX.md is not one", () => {
  const result = oneSet({ "INDEX.md": f("# Home"), "index.MD": f("x") });
  expect(codes(result)).toEqual(["missing_entry_point"]);
});

test("the refusal says either start page will do", () => {
  const result = oneSet({ "notes.md": f("x") });
  const text = message(result, "missing_entry_point");
  expect(text).toContain("index.html or index.md");
});

test("a nested index.md is named as the likeliest start page", () => {
  const result = oneSet({ "docs/index.md": f("x") });
  expect(message(result, "missing_entry_point")).toContain("Found docs/index.md");
});

test("with a build folder, markdown outside it stays a source", () => {
  const result = built({ "dist/index.html": f("x"), "README.md": f("# notes"), "dist/guide.md": f("y") });
  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["guide.md", "index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["README.md"]);
});

test("entryPointIn prefers index.html when a folder holds both", () => {
  expect(entryPointIn((n) => n === "index.md" || n === "index.html")).toBe("index.html");
  expect(entryPointIn((n) => n === "index.md")).toBe("index.md");
  expect(entryPointIn(() => false)).toBeNull();
});

// --- blocking checks ---------------------------------------------------------

test("a site without index.html at its root blocks and names the closest match", () => {
  const result = built({ "dist/about.html": f("x"), "dist/app/index.html": f("y") });
  expect(codes(result)).toContain("missing_entry_point");
  const text = message(result, "missing_entry_point");
  expect(text).toContain("the root of dist/");
  expect(text).toContain("dist/app/index.html");
  expect(text).toContain('"dist/app"');
});

test("no site root: a nested index.html is named, with the folder offered as the site", () => {
  const result = oneSet({ "dist/index.html": f("x"), "dist/app.css": f("y") });
  const text = message(result, "missing_entry_point");
  expect(text).toContain("the root of the package");
  expect(text).toContain("Found dist/index.html");
  expect(text).toContain('"dist"');
});

test("a package with no index.html at all is told to publish the built site", () => {
  const result = built({ "src/main.ts": f("x") });
  const text = message(result, "missing_entry_point");
  expect(text).toContain("has neither anywhere");
  expect(text).toContain("built site");
});

test("a declared build folder with the site at the package root suggests publishing as one set", () => {
  const result = built({ "index.html": f("x"), "style.css": f("y") });
  const text = message(result, "missing_entry_point");
  expect(text).toContain("Found index.html");
  expect(text).toContain("without a built-site folder");
});

test("empty package blocks (and reports missing entry point too)", () => {
  const result = built({});
  expect(codes(result)).toEqual(["empty_package", "missing_entry_point"]);
});

test("directory-only entries count as an empty package", () => {
  const result = built({ "dist/": bytes(0) });
  expect(codes(result)).toContain("empty_package");
});

test("total size over the package limit blocks", () => {
  const result = built({ "dist/index.html": bytes(11) }, { ...DEFAULT_LIMITS, maxPackageBytes: 10 });
  expect(codes(result)).toContain("package_too_large");
});

test("a single file over the file limit blocks and names it", () => {
  const result = built(
    { "dist/index.html": f("ok"), "dist/big.js": bytes(6) },
    { ...DEFAULT_LIMITS, maxFileBytes: 5 },
  );
  const v = result.blocking.find((b) => b.code === "file_too_large");
  expect(v?.message).toContain("dist/big.js");
});

test("more files than the count limit blocks", () => {
  const result = built(
    { "dist/index.html": f("x"), "src/a.ts": f("y") },
    { ...DEFAULT_LIMITS, maxFileCount: 1 },
  );
  expect(codes(result)).toContain("too_many_files");
});

test("several blocking violations are reported together", () => {
  const limits: Limits = { maxPackageBytes: 1, maxFileBytes: 1, maxFileCount: 0 };
  const result = built({ "src/a.ts": bytes(2) }, limits);
  // No entry point, over package size, over file size, over count — all at once.
  expect(codes(result)).toEqual([
    "file_too_large",
    "missing_entry_point",
    "package_too_large",
    "too_many_files",
  ]);
});

// --- filtering checks --------------------------------------------------------

test("disallowed type in the site is dropped, not blocked", () => {
  const result = built({ "dist/index.html": f("x"), "dist/run.exe": f("MZ") });
  expect(result.blocking).toEqual([]);
  expect(result.servable["run.exe"]).toBeUndefined();
  expect(result.dropped).toEqual([{ path: "dist/run.exe", reason: "disallowed file type" }]);
});

test("project source files (code, docs, extensionless config) are kept", () => {
  const result = built({
    "dist/index.html": f("x"),
    "src/server.ts": f("y"),
    "README.md": f("z"),
    "Dockerfile": f("d"),
  });
  expect(result.dropped).toEqual([]);
  expect(Object.keys(result.sources).sort()).toEqual(["Dockerfile", "README.md", "src/server.ts"]);
});

test("nested extensionless config is kept (extension read from base name)", () => {
  const result = built({
    "dist/index.html": f("x"),
    "config/Dockerfile": f("d"),
    "scripts/Makefile": f("m"),
  });
  expect(result.dropped).toEqual([]);
  expect(Object.keys(result.sources).sort()).toEqual(["config/Dockerfile", "scripts/Makefile"]);
});

test("a binary/executable in the sources is dropped with a warning", () => {
  const result = built({
    "dist/index.html": f("x"),
    "src/main.ts": f("y"),
    "tools/test.exe": f("MZ"),
  });
  expect(result.blocking).toEqual([]);
  expect(result.sources["tools/test.exe"]).toBeUndefined();
  expect(Object.keys(result.sources)).toEqual(["src/main.ts"]);
  expect(result.dropped).toEqual([{ path: "tools/test.exe", reason: "disallowed file type" }]);
});

test("unsafe paths are dropped from both servable and sources", () => {
  const result = built({
    "dist/index.html": f("ok"),
    "../escape.html": f("x"),
    "dist/../sneak.html": f("x"),
    "/etc/passwd": f("x"),
    "back\\slash.html": f("x"),
    "C:/win.html": f("x"),
  });

  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable)).toEqual(["index.html"]);
  // Nothing safe sits outside dist/, so the site doubles as the sources set.
  expect(Object.keys(result.sources)).toEqual(["dist/index.html"]);
  expect(result.dropped.map((d) => d.path).sort()).toEqual([
    "../escape.html",
    "/etc/passwd",
    "C:/win.html",
    "back\\slash.html",
    "dist/../sneak.html",
  ]);
});

// --- ignored junk -----------------------------------------------------------

test("isIgnored matches build/VCS junk at any depth", () => {
  expect(isIgnored("node_modules/react/index.js")).toBe(true);
  expect(isIgnored("packages/x/node_modules/dep.js")).toBe(true);
  expect(isIgnored(".git/config")).toBe(true);
  expect(isIgnored("dist/.DS_Store")).toBe(true);
  expect(isIgnored("src/main.ts")).toBe(false);
  expect(isIgnored("dist/index.html")).toBe(false);
});

test("isIgnored matches secrets (env files, keys, certs, credentials)", () => {
  expect(isIgnored(".env")).toBe(true);
  expect(isIgnored("config/.env.production")).toBe(true);
  expect(isIgnored("certs/server.pem")).toBe(true);
  expect(isIgnored("secret.key")).toBe(true);
  expect(isIgnored(".npmrc")).toBe(true);
  expect(isIgnored("deploy/id_rsa")).toBe(true);
  expect(isIgnored("src/env.ts")).toBe(false); // not a dotenv file
});

test("secrets are excluded entirely: not stored, not warned, not counted", () => {
  const result = built({
    "dist/index.html": f("x"),
    "src/main.ts": f("y"),
    ".env": f("API_KEY=shh"),
    "certs/tls.pem": f("-----BEGIN-----"),
  });
  expect(result.blocking).toEqual([]);
  expect(result.dropped).toEqual([]); // silent, like junk
  expect(Object.keys(result.sources)).toEqual(["src/main.ts"]);
});

test("ignored junk is excluded entirely: not stored, not warned, not counted", () => {
  const result = built(
    {
      "dist/index.html": f("x"),
      "src/main.ts": f("y"),
      "node_modules/dep/index.js": f("z"),
      ".git/HEAD": f("ref"),
      ".DS_Store": f("junk"),
    },
    { ...DEFAULT_LIMITS, maxFileCount: 2 },
  );

  expect(result.blocking).toEqual([]); // junk did not push past maxFileCount=2
  expect(result.dropped).toEqual([]); // junk is silent, not a warning
  expect(Object.keys(result.sources)).toEqual(["src/main.ts"]);
});

test("type-dropped site files do not count toward size or count limits", () => {
  // Only dist/index.html is stored; the dropped .exe must not push us over count=1.
  const result = built(
    { "dist/index.html": f("x"), "dist/run.exe": f("MZ") },
    { ...DEFAULT_LIMITS, maxFileCount: 1 },
  );
  expect(result.blocking).toEqual([]);
});

test("a package that is nothing but the built site keeps it as the version's sources", () => {
  // Nothing sits outside dist/, so reads would have nowhere to answer from; the
  // transferred files become the sources at their package paths.
  const result = built({ "dist/index.html": f("x"), "dist/app.css": f("body{}") });
  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.servable).sort()).toEqual(["app.css", "index.html"]);
  expect(Object.keys(result.sources).sort()).toEqual(["dist/app.css", "dist/index.html"]);
});

test("one file outside the site root is enough to make it the sources set", () => {
  const result = built({ "dist/index.html": f("x"), "package.json": f("{}") });
  expect(result.blocking).toEqual([]);
  expect(Object.keys(result.sources)).toEqual(["package.json"]);
});
