// Whether a draft holds exactly what the site already shows. Asked only by the agent's
// publish: an agent that re-publishes after a failed edit otherwise adds a version that
// differs from the live one in nothing, and reports the change as made.

import { collectVersionArchive, listVersionPaths, versionTarget } from "@/lib/projects/files";
import { activeVersion, type Project, type VersionRow } from "@/lib/projects/repo";

/** The live version's number when the draft's sources are byte for byte the same, else null. */
export async function sameAsLive(project: Project, draft: VersionRow): Promise<number | null> {
  const live = await activeVersion(project);
  // A built package (a site root) keeps its site apart from its sources: the same sources
  // can build into a different site, so only a version edited file by file is compared.
  if (!live || live.id === draft.id || live.siteRoot !== "" || draft.siteRoot !== "") return null;
  const [draftPaths, livePaths] = await Promise.all([
    listVersionPaths(versionTarget(project, draft)),
    listVersionPaths(versionTarget(project, live)),
  ]);
  // The listing is cheap and settles nearly every real publish before a byte is read.
  if (draftPaths.length !== livePaths.length || draftPaths.some((path, i) => path !== livePaths[i])) return null;
  const [draftFiles, liveFiles] = await Promise.all([
    collectVersionArchive(versionTarget(project, draft)),
    collectVersionArchive(versionTarget(project, live)),
  ]);
  const same = draftPaths.every((path) => {
    const a = draftFiles[path];
    const b = liveFiles[path];
    return a !== undefined && b !== undefined && Buffer.from(a).equals(b);
  });
  return same ? live.version : null;
}
