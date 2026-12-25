"use client";

import { useLingui } from "@lingui/react/macro";
import { BadgeCheck } from "lucide-react";
import { useRef } from "react";

import {
  ClaudeCodeMark,
  ClaudeMark,
  CodexMark,
  CursorMark,
  GeminiMark,
  GrokMark,
  MuseMark,
  OpenAiMark,
} from "@/components/agent-logos";
import { CONNECT_TOOLS, type ConnectTool, type ConnectToolSlug } from "@/lib/connect/tools";
import { cn } from "@/lib/utils";

/**
 * How many tools sit in a row — what a vertical arrow moves by. Tailwind reads class
 * names as literals, so the `grid-cols-4` below cannot be built from this and the two
 * have to be changed together; keeping the number named at least makes that visible
 * the next time the grid grows.
 */
const COLUMNS = 4;

/**
 * The first screen's question, answered by name: eight tools, four to a row, one of
 * them always picked. The visitor recognises their own tool and
 * nothing else is asked of them — which connection it uses is settled by the table,
 * never put to them as a choice.
 *
 * A radio group, not tabs: the pick has no single panel of its own — it decides both
 * the action below the grid and the window in the animation beside it — and "one of
 * eight" is exactly what a radio group means. Arrow keys move the choice and the focus
 * together, as the pattern promises, and only the picked item is reachable by Tab so
 * focus is never stranded on an item Tab cannot return to.
 */
export function ToolGrid({
  selected,
  onSelect,
  isListed = () => false,
}: {
  selected: ConnectToolSlug;
  onSelect: (slug: ConnectToolSlug) => void;
  /** Whether the tool adds the connector from a verified listing, which the cell stamps. */
  isListed?: (slug: ConnectToolSlug) => boolean;
}): React.JSX.Element {
  const { t } = useLingui();
  const items = useRef(new Map<ConnectToolSlug, HTMLButtonElement>());

  /** Moves the choice and the keyboard focus together. */
  function step(slug: ConnectToolSlug): void {
    onSelect(slug);
    items.current.get(slug)?.focus();
  }

  /** Arrows wrap around the items; Home/End jump to the ends. */
  function onKeyDown(event: React.KeyboardEvent<HTMLButtonElement>): void {
    const slugs = CONNECT_TOOLS.map((tool) => tool.slug);
    const current = slugs.indexOf(selected);
    const last = slugs.length - 1;
    const total = slugs.length;
    // Up and down are here too: the items sit in rows, so a vertical arrow is as
    // natural a move as a horizontal one, and it moves by a whole row.
    if (event.key === "ArrowRight") step(slugs[current === last ? 0 : current + 1]);
    else if (event.key === "ArrowLeft") step(slugs[current === 0 ? last : current - 1]);
    else if (event.key === "ArrowDown") step(slugs[(current + COLUMNS) % total]);
    else if (event.key === "ArrowUp") step(slugs[(current + total - COLUMNS) % total]);
    else if (event.key === "Home") step(slugs[0]);
    else if (event.key === "End") step(slugs[last]);
    else return;
    event.preventDefault();
  }

  return (
    <div
      role="radiogroup"
      aria-label={t`Your tool`}
      className="grid grid-cols-4 gap-2"
    >
      {CONNECT_TOOLS.map((tool) => {
        const picked = tool.slug === selected;
        return (
          <button
            key={tool.slug}
            ref={(node) => {
              if (node) items.current.set(tool.slug, node);
              else items.current.delete(tool.slug);
            }}
            type="button"
            role="radio"
            aria-checked={picked}
            tabIndex={picked ? 0 : -1}
            onClick={() => onSelect(tool.slug)}
            onKeyDown={onKeyDown}
            className={cn(
              // Labels wrap rather than truncate: four to a row on a phone leaves
              // "Claude Code" too little width to sit on one line, and half a brand
              // name is worse than two lines of it.
              "relative flex min-w-0 flex-col items-center gap-2 rounded-xl border px-2 py-3.5 text-center text-xs leading-tight transition-colors sm:text-sm",
              picked
                ? "border-brand bg-brand/5 font-medium text-foreground"
                : "border-border text-muted-foreground hover:border-foreground/25 hover:text-foreground",
            )}
          >
            <ToolMark tool={tool} />
            <span className="min-w-0">
              <ToolLabel tool={tool} />
            </span>
            {/* The stamp belongs to the tool, not to the press: what is verified and
                listed is the connector this tool adds, and the visitor can see that
                before picking anything. Last in the cell so the first mark inside it
                stays the tool's own. Decorative: the line under the grid says it in
                words as soon as the tool is picked. */}
            {isListed(tool.slug) && (
              <BadgeCheck aria-hidden className="absolute top-1 right-1 size-3.5 text-brand" />
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The tool's own mark.
 *
 * One mark per tool, never a company's stood in for a product's: Claude Code and
 * Codex ship their own icons, and the visitor is looking for the picture they see
 * every day, not for who makes it. The record is exhaustive over the table, so a row
 * added without a mark fails to compile rather than shipping blank.
 */
const MARKS: Record<ConnectTool["slug"], (props: { className?: string }) => React.JSX.Element> = {
  claude: ClaudeMark,
  "claude-code": ClaudeCodeMark,
  codex: CodexMark,
  chatgpt: OpenAiMark,
  cursor: CursorMark,
  gemini: GeminiMark,
  grok: GrokMark,
  muse: MuseMark,
};

function ToolMark({ tool }: { tool: ConnectTool }): React.JSX.Element {
  const Mark = MARKS[tool.slug];
  return <Mark className="size-6" />;
}

/** Brand names go in verbatim: every cell is a brand. */
function ToolLabel({ tool }: { tool: ConnectTool }): React.JSX.Element {
  return <>{tool.label}</>;
}
