import { isProjectBlocked } from "@/lib/admin/state";
import { parseVersionAddress } from "@/lib/projects/version-address";
import { findPublicationByToken } from "@/lib/projects/version-lookup";
import { versionScope } from "@/lib/review/access";
import { nothingHere } from "@/lib/review/gate";
import { versionRoot } from "@/lib/site/addresses";
import { filePath, onOwnHost, rootWithSlash } from "@/lib/site/path-routes";
import { servePathSite, splitKey } from "@/lib/site/path-site";
import { serveVersionHost } from "@/lib/site/version-host";

interface RouteContext {
  params: Promise<{ address: string; path?: string[] }>;
}

/**
 * A version's or the draft's own address on an instance of one address:
 * `/v/<version>/…`, for the project's members as on its own host. On an instance with a
 * sites domain the same address moves to the version's own host.
 */
async function serve(req: Request, ctx: RouteContext): Promise<Response> {
  const { address, path = [] } = await ctx.params;
  const moved = onOwnHost(req, address);
  if (moved !== null) return moved;

  const parsed = parseVersionAddress(address);
  if (parsed === null) return nothingHere();
  const spelled = `/v/${encodeURIComponent(address)}`;
  const { key, rest } = splitKey(path);
  const slash = rootWithSlash(req, key === null ? spelled : `${spelled}/~${key}`);
  if (slash !== null) return slash;

  const scope = versionScope(parsed.token);
  const root = new URL(versionRoot(parsed.token)).pathname;
  const place = { ref: parsed.token, root };
  const files = filePath(req, rest);
  // A version gone or a blocked project answers on its own, before anything is asked.
  const hit = await findPublicationByToken(parsed.token);
  const open = hit !== null && !(await isProjectBlocked(hit.project));
  return await servePathSite(req, {
    scope,
    place,
    spelled,
    key,
    rest: files,
    target: open && hit !== null ? { project: hit.project, kind: "version", scope } : null,
    serve: async (r, routePrefix, widgetRoot) =>
      await serveVersionHost(r, { address: parsed.token, path: files, routePrefix, place, root: widgetRoot }),
  });
}

export const GET = serve;
export const POST = serve;
export const PATCH = serve;
export const DELETE = serve;
export const OPTIONS = serve;
