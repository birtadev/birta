// The behaviour hints every agent tool carries (MCP `annotations`), in the four shapes
// this surface actually has. They live here, beside the shared tool specs, because a
// client reads them to decide what it may call without stopping to ask the owner.
//
// The lines follow the ChatGPT plugin guidelines, which a store review checks:
// - `destructiveHint` is true for every write that is not purely additive. Overwriting
//   counts as much as deleting, and being able to undo a change (history, rollback) does
//   not make it non-destructive.
// - `openWorldHint` is true when the effect reaches past the owner's own account: the
//   project address others may open, a review thread guests read, a
//   form the public submits, an arbitrary domain, other people's accounts. Renaming a
//   project is the one write that stays inside.
// - `idempotentHint` is true only for reads; every write is treated as one whose repeat
//   may have a further effect.
// All four are always set, never left for the client to assume.

/** Reads only; nothing on the service changes. */
export const TOOL_READS = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: true,
} as const;

/** Adds something that reaches past the account: a link-open draft, a public form, people's access, a domain. */
export const TOOL_ADDS_OPEN_WORLD = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: true,
  idempotentHint: false,
} as const;

/** Overwrites something only the owner's account sees (a project's name). */
export const TOOL_REPLACES = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
  idempotentHint: false,
} as const;

/** Overwrites or removes past the account: the live site, a link-open version, a form, a thread, access, a domain. */
export const TOOL_REPLACES_OPEN_WORLD = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
  idempotentHint: false,
} as const;
