// The agent's own mentions: every message in which its person called it into
// a still-open thread with "@<short name>". One text and one rendering; an agent
// that receives MCP events gets the same mentions pushed, and this
// is how every other agent — and one that was away — picks them up.

import { utcStamp } from "./http";

/** What list_mentions gives. */
export const LIST_MENTIONS_DESCRIPTION =
  "List the review messages in which the person you work for called you by your short name " +
  '("@claude", "@codex") in threads that are still open, newest first: the project, the ' +
  "thread's number, the version a reply lands on, the message, its author and when it was " +
  "written. A mention stays listed until its thread is closed; a name added by editing a " +
  "message later is not a mention.";

/** One mention as list_mentions carries it. */
export interface MentionView {
  id: string;
  project: string;
  projectName: string;
  thread: number;
  version: number | null;
  message: string;
  author: string;
  mentionedAt: string;
}

/** What list_mentions reads: the caller's short name (null: it has none) and its mentions. */
export interface MentionList {
  handle: string | null;
  mentions: MentionView[];
}

/** The answer an agent reads for list_mentions. */
export function mentionsText(list: MentionList): string {
  if (list.handle === null) {
    return (
      "Nobody can mention you: this connection has no short name in Birta. Read remarks with " +
      "list_version_comments when your person asks."
    );
  }
  if (list.mentions.length === 0) {
    return (
      `No mentions of @${list.handle} in open threads. Read all the remarks of a project with ` +
      "list_version_comments only when your person asks for that."
    );
  }
  const lines = list.mentions.map((mention) => {
    const where = mention.version === null ? "" : `, answer on version ${mention.version}`;
    const quoted = mention.message
      .split("\n")
      .map((line) => `  > ${line}`)
      .join("\n");
    return (
      `- ${mention.project} (${mention.projectName}), thread #${mention.thread}${where} — ` +
      `${mention.author || "your person"}, ${utcStamp(mention.mentionedAt)}:\n${quoted}`
    );
  });
  return (
    `@${list.handle} is mentioned in ${list.mentions.length} open thread message(s), newest first:\n\n` +
    `${lines.join("\n")}\n\n` +
    "For each: read the thread with list_version_comments, do what the message asks, answer " +
    "with reply_to_thread."
  );
}
