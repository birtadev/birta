// What an agent is given when it asks for a version's comments: the
// mapping from what is stored to the shape @/lib/publish renders.

import type { VersionCommentThread } from "@/lib/publish";

import type { Project, VersionRow } from "@/lib/projects/repo";

import { isActualVersion } from "./actual";
import { agentThreadDocuments } from "./documents";
import { placedVersion, settlePlaces } from "./relocate";
import { listThreads } from "./repo";

/**
 * Every thread of the project, oldest first, each with its place on this version or
 * without one, in the shape the agent's tool renders.
 */
export async function versionCommentThreads(
  project: Project,
  version: VersionRow,
): Promise<VersionCommentThread[]> {
  // The agent reading a version's remarks is one of the moments its missing places are
  // worked out — on a past version too.
  await settlePlaces(placedVersion(project, version), isActualVersion(version, project));
  const threads = (await listThreads(project.id, version.id)).map((thread) => ({
    ...thread,
    // A thread with no place here is described by the element it is looking for.
    where: thread.place ?? thread.sought,
  }));
  // Where a thread left on a markdown document is in this version's files.
  const documents = await agentThreadDocuments(
    version,
    threads.map((thread) => ({ id: thread.id, selector: thread.where.selector, document: thread.document })),
  );
  return threads.map((thread) => {
    const { where } = thread;
    const document = documents.get(thread.id);
    return {
      number: thread.number,
      page: where.page,
      element: where.label,
      selector: where.selector,
      // Only on a markdown document page.
      ...(document === undefined ? {} : { document }),
      resolved: thread.resolvedAt !== null,
      placed: thread.place !== null,
      messages: thread.messages.map((message) => ({
        author: message.author,
        // Whether that signature is an issued nickname rather than an account: an agent
        // acting on a remark should know whether it came from someone who works on the
        // project or from someone the owner sent the link to.
        guest: message.guest,
        // An agent's message, signed with the person it acts for.
        agent: message.agent,
        agentName: message.agentName,
        version: message.version,
        at: message.createdAt.toISOString(),
        edited: message.editedAt !== null,
        body: message.body,
        // The element change a remark carries; absent on everything else.
        ...(message.change === null ? {} : { change: message.change }),
      })),
    };
  });
}
