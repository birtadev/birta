// Calling an agent into a review thread with "@".

import { mentions } from "@/extensions/mentions";
import { canMention } from "@/lib/projects/roles";

import { noteAgentMentions } from "./agent-mentions";
import type { ReviewViewer } from "./viewer";

/**
 * Take the mentions a new message makes: one from the owner or the edit role that names
 * one of the person's own agents or the agent this version answers with.
 * Anything else stays text. Editing a message never comes here, so a mention added by
 * an edit calls nobody.
 */
export async function noteMention(
  viewer: ReviewViewer,
  threadId: string,
  messageId: string,
  body: string,
): Promise<void> {
  if (viewer.kind === "guest" || !canMention(viewer.role)) return;
  // The person's own agents first: they are called whether or not the version's one is,
  // and the order of their answers is not ours to set.
  await noteAgentMentions(viewer.userId, threadId, messageId, body);
  await mentions.noted({ userId: viewer.userId, threadId, messageId, body });
}
