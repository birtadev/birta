/**
 * The tools a person connects, by the names they recognise. Growing the
 * grid is a row here plus its mark (components/tool-grid). Labels are brand names, kept
 * verbatim and never localized.
 */
export const CONNECT_TOOLS = [
  { slug: "claude", label: "Claude" },
  { slug: "claude-code", label: "Claude Code" },
  { slug: "codex", label: "Codex" },
  { slug: "chatgpt", label: "ChatGPT" },
  { slug: "cursor", label: "Cursor" },
  { slug: "gemini", label: "Gemini" },
  { slug: "grok", label: "Grok" },
  { slug: "muse", label: "Muse" },
] as const satisfies readonly { slug: string; label: string }[];

/** One row of the grid; its slug is also the page of the documentation that connects it. */
export type ConnectTool = (typeof CONNECT_TOOLS)[number];

/** Slug of a tool in the grid. */
export type ConnectToolSlug = ConnectTool["slug"];
