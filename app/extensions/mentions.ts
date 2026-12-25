import type { MentionsExtension } from "@/lib/extension-points/mentions";
import type { MentionAgentDto } from "@/lib/review/reader";

/** On an instance "@" calls only the agents people connected themselves. */
export const mentions: MentionsExtension = {
  offered: (): MentionAgentDto[] => [],
  async noted(): Promise<void> {},
  sweep(): void {},
};
