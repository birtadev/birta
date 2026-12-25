import { isProjectBlocked } from "@/lib/admin/state";
import { findActiveProjectBySlug } from "@/lib/projects/repo";
import { projectScope } from "@/lib/review/access";
import { nothingHere } from "@/lib/review/gate";
import { projectRoot } from "@/lib/site/addresses";
import { filePath, onOwnHost, rootWithSlash } from "@/lib/site/path-routes";
import { servePathSite, splitKey } from "@/lib/site/path-site";
import { serveProjectHost } from "@/lib/site/project-host";

interface RouteContext {
  params: Promise<{ project: string; path?: string[] }>;
}

/**
 * A project's address on an instance of one address: `/s/<project>/…`, behind
 * the project's general access as on its own host. On an instance with a sites domain the
 * same address moves to the project's own host.
 */
async function serve(req: Request, ctx: RouteContext): Promise<Response> {
  const { project: label, path = [] } = await ctx.params;
  const moved = onOwnHost(req, label);
  if (moved !== null) return moved;

  const spelled = `/s/${encodeURIComponent(label)}`;
  const { key, rest } = splitKey(path);
  const slash = rootWithSlash(req, key === null ? spelled : `${spelled}/~${key}`);
  if (slash !== null) return slash;

  const found = await findActiveProjectBySlug(label.toLowerCase());
  // A deleted project and one that never was answer alike.
  if (found === null) return nothingHere();
  const root = new URL(projectRoot(found.slug)).pathname;
  const files = filePath(req, rest);
  const blocked = await isProjectBlocked(found);
  return await servePathSite(req, {
    scope: projectScope(found.id),
    place: { ref: found.slug, root },
    spelled,
    key,
    rest: files,
    // A blocked project answers on its own, before anything is asked.
    target: blocked ? null : { project: found, kind: "project", scope: projectScope(found.id) },
    serve: async (r, routePrefix, widgetRoot) =>
      await serveProjectHost(r, found, files, routePrefix, { ref: found.slug, root }, widgetRoot),
  });
}

export const GET = serve;
export const POST = serve;
export const PATCH = serve;
export const DELETE = serve;
export const OPTIONS = serve;
