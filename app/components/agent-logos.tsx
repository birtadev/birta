/**
 * Brand marks for the tools the connect screens offer, drawn from
 * the shared table in lib/brand/agent-marks.ts and inlined rather than fetched so the
 * grid costs no extra requests and inherits `currentColor` for the page's neutral
 * treatment.
 *
 * Every tool wears its own mark: Claude Code and Codex are separate products with
 * separate icons, and lending them their parent company's would put the same picture
 * on two different cells of the grid.
 *
 * A mark sits beside its tool's name in the grid, so it carries no accessible name
 * of its own: read out, "Claude Claude" would say the same thing twice.
 */

import {
  CLAUDE_CODE_MARK,
  CLAUDE_MARK,
  CODEX_MARK,
  CURSOR_MARK,
  GEMINI_MARK,
  GROK_MARK,
  MUSE_MARK,
  NOUS_MARK,
  OPENAI_MARK,
  type AgentMark,
} from "@/lib/brand/agent-marks";

/** A brand mark, filled with the current text color. */
function Mark({ mark, className }: { mark: AgentMark; className?: string }): React.JSX.Element {
  return (
    <svg viewBox={mark.viewBox} aria-hidden className={className}>
      <path
        fill="currentColor"
        fillRule={mark.evenOdd ? "evenodd" : undefined}
        clipRule={mark.evenOdd ? "evenodd" : undefined}
        d={mark.d}
      />
    </svg>
  );
}

/** Anthropic's Claude, the chat — the burst it goes by everywhere. */
export function ClaudeMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={CLAUDE_MARK} className={className} />;
}

/** Claude Code, the tool in the terminal — its own pixelled mark. */
export function ClaudeCodeMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={CLAUDE_CODE_MARK} className={className} />;
}

/** OpenAI's Codex, which has a mark of its own rather than the company's. */
export function CodexMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={CODEX_MARK} className={className} />;
}

/** Cursor, the editor that works with the files on the owner's computer. */
export function CursorMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={CURSOR_MARK} className={className} />;
}

/** OpenAI, for ChatGPT — the company's own mark, as the chat carries it. */
export function OpenAiMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={OPENAI_MARK} className={className} />;
}

/** Google's Gemini, the chat — its four-pointed spark. */
export function GeminiMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={GEMINI_MARK} className={className} />;
}

/** xAI's Grok — its own swept mark, not X's letter. */
export function GrokMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={GROK_MARK} className={className} />;
}

/** Meta's Muse, the personal agent — its own "m", not Meta's infinity mark. */
export function MuseMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={MUSE_MARK} className={className} />;
}

/** Nous Research's Hermes Agent — it wears its maker's figure, having no mark of its own. */
export function HermesMark({ className }: { className?: string }): React.JSX.Element {
  return <Mark mark={NOUS_MARK} className={className} />;
}
