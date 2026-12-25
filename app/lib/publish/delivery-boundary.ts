// The two boundary statements the product makes about what it serves,
// written once for every surface that reads a string: the agent's publish
// description and the product reference an assistant reads. The docs page states them
// through Lingui and the public pages in their own prose, so those two carry the same
// sentences as literal text, pinned by tests/mcp-reference.test.tsx.
//
// They are two statements, never one. What the product does not have is a product
// decision; how a published app navigates inside itself is a property of the
// delivery. Gluing them turns "there is no server side" into "an app cannot be
// published here", which is the drift this file exists to stop.

/**
 * What a published single-page app does: it is served, and its own navigation has to
 * run through `#`, because the delivery returns the stored file at a path or nothing.
 *
 * A statement of fact, not advice: the product never recommends building a site this
 * way — search does not index paths after `#` as separate pages — and it promises
 * nothing about a direct hit on a regular path, which answers "page not found" today.
 */
export const SPA_DELIVERY_BOUNDARY =
  "A single-page app can be published. Its in-app navigation has to run through `#`: " +
  "with regular paths, opening or refreshing any path other than the root returns " +
  "“page not found”.";

/** What the product does not have at all — the other statement, kept apart from it. */
export const PRODUCT_BOUNDARY =
  "No server side, no database, no server-side authentication, no always-on processes.";
