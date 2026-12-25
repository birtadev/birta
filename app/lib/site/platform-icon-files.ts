// The platform's icon files in one place: lib/site/platform-icon reads them at
// runtime to answer an icon address a hosted site does not ship, and
// next.config.ts ships the same files into the standalone bundle. One list, so a
// new entry can't reach the serving code while tracing silently leaves the file
// out of the image (a fallback that degrades back to a 404 in production only).
//
// Deliberately import-free: next.config.ts pulls this in during the build, where
// no app runtime — env config, logger — exists yet.

/** One icon address a hosted site can inherit, and the file that answers it. */
export interface PlatformIcon {
  /** Path segments under the app root. */
  readonly file: readonly string[];
  readonly type: string;
}

/** Root-level icon addresses covered for a site that ships none of its own. */
export const PLATFORM_ICONS: Readonly<Record<string, PlatformIcon>> = {
  // What a browser fetches on its own when the page declares no icon.
  "favicon.ico": { file: ["app", "favicon.ico"], type: "image/x-icon" },
  // Declared-but-missing icons: a generated page often links one of these
  // without the file ever landing in the bundle, and a broken link shows the
  // blank icon just the same.
  "favicon.svg": { file: ["app", "icon.svg"], type: "image/svg+xml" },
  "favicon.png": { file: ["public", "icon-512.png"], type: "image/png" },
  // iOS asks for these at the root on "add to home screen", link or no link.
  "apple-touch-icon.png": { file: ["app", "apple-icon.png"], type: "image/png" },
  "apple-touch-icon-precomposed.png": { file: ["app", "apple-icon.png"], type: "image/png" },
};

/**
 * The same files as build-time tracing paths (deduplicated — two addresses can
 * share one file), for next.config.ts's outputFileTracingIncludes.
 */
export const PLATFORM_ICON_TRACE_PATHS: readonly string[] = [
  ...new Set(Object.values(PLATFORM_ICONS).map(({ file }) => `./${file.join("/")}`)),
];
