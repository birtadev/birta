import { BirtaMark } from "@/components/birta-mark";
import { ClaudeMark, OpenAiMark } from "@/components/agent-logos";
import type { ChatMark } from "@/lib/mcp/chat-client";
import { cn } from "@/lib/utils";
import { MessageSquare } from "lucide-react";

/** The chat's own mark, or a plain speech bubble when it has not proven who it is. */
function ChatGlyph({ mark }: { mark: ChatMark | null }): React.JSX.Element {
  if (mark === "chatgpt") return <OpenAiMark className="size-[22px]" />;
  if (mark === "claude") return <ClaudeMark className="size-[22px]" />;
  return <MessageSquare aria-hidden className="size-5" strokeWidth={1.75} />;
}

/**
 * The chat and the product side by side, joined by a dotted line, above a chat
 * connection's sign-in and consent. The picture says what is being connected, so
 * the words under it do not have to say "asking for access".
 */
export function ChatBridge({
  mark,
  linked = false,
}: {
  mark: ChatMark | null;
  /** On the consent step the line takes the accent: the two are about to be joined. */
  linked?: boolean;
}): React.JSX.Element {
  return (
    <div aria-hidden className="flex items-center justify-center gap-2.5">
      <span className="flex size-11 items-center justify-center rounded-xl border text-foreground">
        <ChatGlyph mark={mark} />
      </span>
      <span
        className={cn(
          "w-7 border-t-2 border-dotted",
          linked ? "border-brand dark:border-brand-bright" : "border-border",
        )}
      />
      <span className="flex size-11 items-center justify-center rounded-xl border">
        <BirtaMark className="size-7.5 text-brand dark:text-brand-bright" />
      </span>
    </div>
  );
}
