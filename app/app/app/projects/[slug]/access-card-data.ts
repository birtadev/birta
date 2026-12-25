import { loadAccessBlock } from "@/lib/projects/access-block";
import type { Project } from "@/lib/projects/repo";
import type { ProjectRole } from "@/lib/projects/roles";

import type { AccessCardProps } from "./access-card";

/** The block's props for this reader — one read for both pages that render it; the page adds the block state. */
export async function accessCardProps(
  project: Project,
  role: ProjectRole,
  viewerId: string,
): Promise<Omit<AccessCardProps, "blocked">> {
  const block = await loadAccessBlock(project, role, viewerId);
  return {
    projectSlug: project.slug,
    viewerId,
    role,
    owner: block.owner,
    members: block.members,
    invites: block.invites,
    requests: block.requests,
    settings: {
      access: block.access,
      linkRole: block.linkRole,
      indexing: block.indexing,
      passwordOn: block.passwordOn,
      password: block.password,
    },
    link: block.link,
    requestPending: block.requestPending,
  };
}
