// Shared package validation for the publish flow. Kept as a single
// module with no relative imports so every consumer resolves it the same way:
// tsc/NodeNext (CLI), Turbopack/bundler (Next app), and the Bun test runner.

// Static-file knowledge: the Content-Type map doubles as the allow-list of
// extensions that may be served, so the two can never drift apart.
const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  // .mjs must be a JS type or browsers refuse to execute the module script.
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  webmanifest: "application/manifest+json",
  wasm: "application/wasm",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  ico: "image/x-icon",
  webp: "image/webp",
  avif: "image/avif",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  txt: "text/plain; charset=utf-8",
  // Markdown documents: stored as written and served as a readable page,
  // which the serving side renders — this type is what the stored object carries.
  md: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  // Archives are served as downloads, so a site can hand out a packaged bundle.
  zip: "application/zip",
};

/**
 * Extension (no dot, lower-case) of a path's file name. Operates on the base
 * name only, so a nested extensionless file (src/Dockerfile) matches the same
 * way as one at the root (Dockerfile -> "dockerfile", .gitignore -> "gitignore").
 */
export function extensionOf(path: string): string {
  const name = path.split("/").pop() ?? "";
  return name.split(".").pop()?.toLowerCase() ?? "";
}

/** Pick a Content-Type from a file path so the storage serves it with the right header. */
export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extensionOf(path)] ?? "application/octet-stream";
}

/** Extensions that make a site file a markdown document, case-insensitively. */
export const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set(["md", "markdown"]);

/** True when a site file is a markdown document, served as a page rather than as is. */
export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_EXTENSIONS.has(extensionOf(path));
}

/**
 * The names a version's start page may have, in order of precedence: when a
 * folder holds both, the first one is its page. Compared as written — the extension's
 * case rule does not apply to these names.
 */
export const ENTRY_POINT_NAMES: readonly string[] = ["index.html", "index.md"];

/** The entry point a folder's listing resolves to, or null when it has none. */
export function entryPointIn(hasFile: (name: string) => boolean): string | null {
  return ENTRY_POINT_NAMES.find(hasFile) ?? null;
}

/** Extensions servable from the built site (also drives Content-Type). */
export const ALLOWED_SERVED_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(CONTENT_TYPES));

// Source-tree file types kept in the archive — oriented at Next.js / Astro
// projects: code, markup, styles, config, data, docs, plus the served web/asset
// types. Compiled binaries and executables are intentionally absent, so they are
// dropped wherever they sit in the package. Extensionless/dotfiles map to their
// trailing name (e.g. "Dockerfile" -> "dockerfile", ".gitignore" -> "gitignore").
const SOURCE_EXTRA_EXTENSIONS: readonly string[] = [
  // code
  "ts", "tsx", "jsx", "mts", "cts", "cjs", "astro", "vue", "svelte",
  // styles / preprocessors
  "scss", "sass", "less", "styl", "pcss",
  // markup / docs
  "htm", "md", "mdx", "markdown", "csv", "tsv",
  // data / config (.env is excluded as a secret, see isIgnored)
  "jsonc", "json5", "yml", "yaml", "toml", "ini", "properties",
  "graphql", "gql", "prisma",
  // shell / text scripts (stored as source, never executed by us)
  "sh", "bash", "zsh", "fish", "ps1",
  // lockfiles & dotfile/extensionless config (matched via trailing name)
  "lock", "gitignore", "gitattributes", "nvmrc", "editorconfig",
  "prettierrc", "prettierignore", "eslintrc", "eslintignore", "babelrc",
  "browserslistrc", "dockerignore", "dockerfile", "makefile", "license",
  "readme", "changelog",
  // misc assets that show up in sources
  "bmp", "tiff", "pdf", "mp4", "webm", "mov", "mp3", "wav", "ogg",
];

/** Extensions allowed in the source tree (everything outside the built site). */
export const ALLOWED_SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...Object.keys(CONTENT_TYPES),
  ...SOURCE_EXTRA_EXTENSIONS,
]);

// Storable file types whose bytes are not text. Lives next to the allow-lists
// so the text/binary split can never drift from what packages may contain;
// surfaces that carry file contents as text encode these on the way
// out and decode them on the way in.
export const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  "png", "jpg", "jpeg", "gif", "ico", "webp", "avif",
  "woff", "woff2", "ttf", "otf", "eot", "wasm",
  "bmp", "tiff", "pdf", "mp4", "webm", "mov", "mp3", "wav", "ogg", "zip",
]);

/** True when a stored file's content can travel as text. */
export function isTextPath(path: string): boolean {
  return !BINARY_EXTENSIONS.has(extensionOf(path));
}

// Build-tool and VCS junk that must never be uploaded or stored. Excluded on
// both client and server; not counted toward limits and not reported per file.
const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".cache",
  ".turbo",
  ".vercel",
]);
const IGNORED_FILENAMES: ReadonlySet<string> = new Set([".DS_Store", "Thumbs.db"]);

// Secret material that must never be uploaded or stored — excluded the same way
// as junk (silently, on both client and server). Covers env files, private keys
// and certificates, and well-known credential files.
const SECRET_FILENAMES: ReadonlySet<string> = new Set([
  ".npmrc",
  ".netrc",
  ".pgpass",
  ".git-credentials",
  "id_rsa",
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
]);
const SECRET_EXTENSIONS: ReadonlySet<string> = new Set([
  "pem",
  "key",
  "crt",
  "cer",
  "p12",
  "pfx",
  "keystore",
  "jks",
  "gpg",
  "asc",
  "ppk",
]);

/** True when a filename holds secrets (env files, keys, certs, credentials). */
function isSecretFile(name: string): boolean {
  // .env and every variant (.env.local, .env.production, …); templates included.
  if (name === ".env" || name.startsWith(".env.")) return true;
  if (SECRET_FILENAMES.has(name)) return true;
  return SECRET_EXTENSIONS.has(name.split(".").pop()?.toLowerCase() ?? "");
}

/** True when a path is junk or secrets that must be excluded from the package. */
export function isIgnored(path: string): boolean {
  const segments = path.split("/");
  if (segments.some((s) => IGNORED_SEGMENTS.has(s))) return true;
  const name = segments[segments.length - 1] ?? "";
  return IGNORED_FILENAMES.has(name) || isSecretFile(name);
}

/** Size and count ceilings; supplied by the caller (env on the server, defaults in the CLI). */
export interface Limits {
  maxPackageBytes: number;
  maxFileBytes: number;
  maxFileCount: number;
}

/** Product defaults for the CLI pre-check; the server overrides these from env. */
// A client-side first pass, not the rule: the space one site gets is known to
// the server, so this ceiling is set well above it — a package under it travels and is
// answered by the server itself.
export const DEFAULT_LIMITS: Limits = {
  maxPackageBytes: 200 * 1024 * 1024,
  maxFileBytes: 25 * 1024 * 1024,
  maxFileCount: 2000,
};

/** A reason the whole package is rejected. */
export interface Violation {
  code: string;
  message: string;
}

/** A single file left out of the publish, with the reason, surfaced as a warning. */
export interface DroppedFile {
  path: string;
  reason: string;
}

export interface ValidationResult {
  // Non-empty → reject the whole package; lists every problem at once.
  blocking: Violation[];
  // Files left out but the package still publishes; shown to the user as warnings.
  dropped: DroppedFile[];
  // Files to serve, keyed by their path with the site root stripped.
  servable: Record<string, Uint8Array>;
  // The version's sources, keyed by their original package path: everything
  // outside the site root, or the whole package when the package is the site.
  sources: Record<string, Uint8Array>;
  // What the package actually costs in storage: the files it contributes, each
  // counted once (a package that is its own site is stored twice but weighs once).
  // Junk and dropped files are not in it — the number the limit is measured
  // against has to be what is kept, not what was uploaded.
  storedBytes: number;
}

/**
 * Why a zip entry path is unsafe to write, or null when it is safe. Guards
 * against zip-slip: paths that escape the project root once joined to it. Also
 * used by the online MCP file edits to reject an unsafe path up front.
 */
export function unsafePathReason(path: string): string | null {
  if (path === "") return "path is empty";
  if (path.includes("\0")) return "path contains a null byte";
  if (path.includes("\\")) return "path contains a backslash";
  // Windows drive prefix (C:\, c:/) — never valid for a web asset.
  if (/^[a-zA-Z]:/.test(path)) return "path has a drive prefix";
  if (path.startsWith("/")) return "path is absolute";
  if (path.split("/").includes("..")) return "path escapes the project root";
  return null;
}

// Where a version's site sits inside the package it was published from: a
// relative directory ("dist", "packages/web/dist") or "" when the package is the
// site itself. The publisher declares it, so the name "dist" carries
// no special meaning any more.
export type SiteRootResult = { ok: true; siteRoot: string } | { ok: false; reason: string };

/**
 * Canonicalise and check a declared site root in one call, so no caller can
 * store an unchecked path or check an uncanonical one: "./dist/", "dist/" and
 * "dist" are the same directory, "." and "" both mean the package root.
 */
export function parseSiteRoot(value: string): SiteRootResult {
  const trimmed = value.trim();
  const withoutLead = trimmed.startsWith("./") ? trimmed.slice(2) : trimmed;
  const siteRoot = withoutLead.replace(/\/+$/, "");
  if (siteRoot === "" || siteRoot === ".") return { ok: true, siteRoot: "" };
  const unsafe = unsafePathReason(siteRoot);
  if (unsafe) return { ok: false, reason: unsafe };
  const segments = siteRoot.split("/");
  if (segments.includes("") || segments.includes(".")) {
    return { ok: false, reason: 'path has an empty or "." segment' };
  }
  return { ok: true, siteRoot };
}

/**
 * True when this version's site can only be produced where its sources live, so
 * the online surfaces refuse to edit it. Once we run builds ourselves,
 * a version that carries a build command stops needing an external one.
 */
export function needsExternalBuild(siteRoot: string): boolean {
  return siteRoot !== "";
}

/** The package prefix a version's served files sit under; "" when the package is the site. */
export function siteRootPrefix(siteRoot: string): string {
  return siteRoot === "" ? "" : `${siteRoot}/`;
}

/** The package path of the likeliest intended entry point, or null when there is none at all. */
function closestEntryPoint(
  siteRoot: string,
  servable: Record<string, Uint8Array>,
  sources: Record<string, Uint8Array>,
): string | null {
  const prefix = siteRootPrefix(siteRoot);
  const candidates = [
    ...Object.keys(servable).map((rel) => `${prefix}${rel}`),
    ...Object.keys(sources),
  ].filter((path) => ENTRY_POINT_NAMES.some((name) => path === name || path.endsWith(`/${name}`)));
  // Shallowest path first: the one nearest a root is the likeliest intended entry point.
  return candidates.sort((a, b) => a.length - b.length || a.localeCompare(b))[0] ?? null;
}

/**
 * The missing-entry-point refusal, naming the file that was probably meant to be
 * the start page — the client either moves it or declares its folder as the site,
 * instead of guessing which of the two we expect.
 */
function missingEntryPointMessage(
  siteRoot: string,
  servable: Record<string, Uint8Array>,
  sources: Record<string, Uint8Array>,
): string {
  const where = siteRoot === "" ? "the root of the package" : `the root of ${siteRoot}/`;
  const base = `The published site must have index.html or index.md at ${where}.`;
  const candidate = closestEntryPoint(siteRoot, servable, sources);
  if (candidate === null) {
    return (
      `${base} This package has neither anywhere — if the project needs a build, run it ` +
      "and publish with the folder that holds the built site."
    );
  }
  const folder = candidate.includes("/") ? candidate.slice(0, candidate.lastIndexOf("/")) : "";
  const alternative =
    folder === ""
      ? "or publish the package as the site itself, without a built-site folder"
      : `or publish with "${folder}" as the built-site folder`;
  return `${base} Found ${candidate} instead — move it to ${where}, ${alternative}.`;
}

/**
 * Apply the package rules against the declared site root:
 * drop ignored junk and unsafe/unsuitable files (warnings), split the rest into the
 * servable site (site root stripped) and the version's sources, and collect every
 * blocking violation to report together. With no site root the package is the site,
 * so the same files are both — stored twice, counted once against the limits.
 */
export function validatePackage(
  entries: Record<string, Uint8Array>,
  limits: Limits,
  siteRoot: string,
): ValidationResult {
  const dropped: DroppedFile[] = [];
  const servable: Record<string, Uint8Array> = {};
  const sources: Record<string, Uint8Array> = {};
  // One entry per file the package contributes, whichever sets it lands in;
  // blocking checks run on this remainder, after filtering.
  const stored: Array<{ path: string; data: Uint8Array }> = [];
  const prefix = siteRootPrefix(siteRoot);
  const packageIsSite = prefix === "";

  for (const [path, data] of Object.entries(entries)) {
    if (path.endsWith("/")) continue; // directory entry, not a file
    if (isIgnored(path)) continue; // build/VCS junk: never stored, never counted

    const unsafe = unsafePathReason(path);
    if (unsafe) {
      dropped.push({ path, reason: unsafe });
      continue;
    }

    // Outside the site root: sources only, so keep project file types and drop
    // binaries/executables.
    if (!packageIsSite && !path.startsWith(prefix)) {
      if (!ALLOWED_SOURCE_EXTENSIONS.has(extensionOf(path))) {
        dropped.push({ path, reason: "disallowed file type" });
        continue;
      }
      sources[path] = data;
      stored.push({ path, data });
      continue;
    }

    // Served file: must be a web-safe type, otherwise drop it from the site.
    const rel = path.slice(prefix.length);
    if (!ALLOWED_SERVED_EXTENSIONS.has(extensionOf(rel))) {
      dropped.push({ path, reason: "disallowed file type" });
      continue;
    }
    servable[rel] = data;
    // A package that is its own site is also its own sources — the same bytes are
    // stored in both places, and counted once here.
    if (packageIsSite) sources[path] = data;
    stored.push({ path, data });
  }

  // A package that holds nothing but the built site has no separate sources, yet
  // reads always answer from the sources set — so store what was
  // transferred as the version's sources too, at their package paths. Better a
  // readable version than a distinction nobody can act on.
  if (Object.keys(sources).length === 0) {
    for (const file of stored) sources[file.path] = file.data;
  }

  const blocking: Violation[] = [];

  if (stored.length === 0) {
    blocking.push({ code: "empty_package", message: "Package has no storable files." });
  }

  const totalBytes = stored.reduce((sum, file) => sum + file.data.byteLength, 0);
  if (totalBytes > limits.maxPackageBytes) {
    blocking.push({
      code: "package_too_large",
      message: `Package is ${totalBytes} bytes, over the ${limits.maxPackageBytes}-byte limit.`,
    });
  }

  const oversized = stored.filter((file) => file.data.byteLength > limits.maxFileBytes);
  if (oversized.length > 0) {
    const names = oversized.map((file) => file.path).join(", ");
    blocking.push({
      code: "file_too_large",
      message: `Files over the ${limits.maxFileBytes}-byte file limit: ${names}.`,
    });
  }

  if (stored.length > limits.maxFileCount) {
    blocking.push({
      code: "too_many_files",
      message: `Package has ${stored.length} files, over the ${limits.maxFileCount}-file limit.`,
    });
  }

  if (entryPointIn((name) => name in servable) === null) {
    blocking.push({
      code: "missing_entry_point",
      message: missingEntryPointMessage(siteRoot, servable, sources),
    });
  }

  return { blocking, dropped, servable, sources, storedBytes: totalBytes };
}
