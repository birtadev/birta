import type { MentionAgentDto } from "@/lib/review/reader";

/** One message of a person who may call agents. */
export interface MentionMessage {
  userId: string;
  threadId: string;
  messageId: string;
  body: string;
}

/** The agent a version answers mentions with by itself, besides the person's own tools. */
export interface MentionsExtension {
  /** What "@" offers ahead of the person's own agents. */
  offered(): MentionAgentDto[];
  /** A message was just written; take the mention if it calls this agent. */
  noted(message: MentionMessage): Promise<void>;
  /** Pick up what an earlier process left unanswered. Neither awaited nor allowed to throw. */
  sweep(): void;
}
