import type { NextConfig } from "next";

import { extendNextConfig } from "./extensions/next-config";
import { PLATFORM_ICON_TRACE_PATHS } from "./lib/site/platform-icon-files";

// The review widget is browser script served verbatim onto a version's
// pages and onto the project address and its domain — not a module
// of the app, so it is read from disk at request time and has to be carried into the
// standalone bundle explicitly, under each route that serves it.
const REVIEW_WIDGET_TRACE_PATHS = [
  "./lib/review/widget.js",
  "./lib/review/host.js",
  "./lib/review/doc-page.js",
  "./lib/review/widget.css",
  "./lib/review/widget-edit.css",
  "./lib/review/widget-menu.css",
  "./lib/review/change.js",
  "./lib/review/edit-text.js",
  "./lib/review/edit-style.js",
  "./lib/review/tabs.js",
  "./lib/review/selector.js",
  "./lib/review/panels.js",
  "./lib/review/mention.js",
  "./lib/review/messages.js",
  "./lib/review/menu.js",
  "./lib/review/access-window.js",
  "./lib/review/access-controls.js",
  "./lib/review/peek.js",
  "./lib/review/closing.js",
  "./lib/review/live.js",
  "./lib/review/live-apply.js",
  "./lib/review/boot.js",
];

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image: .next/standalone carries
  // the traced node_modules, so the runner stage needs no workspace install.
  output: "standalone",
  // Nothing needs to know what serves the pages.
  poweredByHeader: false,
  outputFileTracingIncludes: {
    // The review widget's sources (REVIEW_WIDGET_TRACE_PATHS above), on every route
    // that serves it.
    //
    // Keyed on the prefix, not on the full route: keys are matched with picomatch, so
    // "[token]" and "[...path]" would be read as character classes and match nothing.
    // The files do currently arrive anyway, through the tracer's own guess about the
    // variable readFileSync in lib/review/asset.ts — which is not something to rely on.
    "/api/preview": [
      ...REVIEW_WIDGET_TRACE_PATHS,
      // A preview answers an icon request the version does not ship, from the same
      // files as the live address below (lib/site/platform-icon).
      ...PLATFORM_ICON_TRACE_PATHS,
    ],
    // The site-serving routes read the platform icon files from disk to stand in
    // for a hosted site that ships none (lib/site/platform-icon). Next serves
    // these as its own metadata/static assets, which tracing can't connect to a
    // runtime read, so name them per serving surface. The list comes from the
    // same module the serving code reads, so the two cannot drift.
    // The diagram script of a document page (lib/documents/page-script.ts).
    "/api/document-page": ["./lib/documents/page-script.js"],
    // The project address and its custom domain carry the widget too.
    "/api/site": [...REVIEW_WIDGET_TRACE_PATHS, ...PLATFORM_ICON_TRACE_PATHS],
    "/api/custom": [...REVIEW_WIDGET_TRACE_PATHS, ...PLATFORM_ICON_TRACE_PATHS],
  },
  // A project's page lives at an address with a trailing slash (/s/<project>/) and its
  // route adds one itself; Next taking it off would send a visitor round in circles.
  skipTrailingSlashRedirect: true,
  // Types are checked by `bun run typecheck` (route types + tsc); the image build does
  // not repeat it.
  typescript: { ignoreBuildErrors: true },
  // Lingui macros (<Trans>, t``) are expanded by the SWC plugin at build time.
  experimental: {
    swcPlugins: [["@lingui/swc-plugin", {}]],
    // Two root layouts (the public language tree and the owner
    // surfaces), so an address matching neither needs a not-found page of its own.
    globalNotFound: true,
  },
};

export default extendNextConfig(nextConfig);
