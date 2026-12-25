import { findActiveProjectBySlug } from "@/lib/projects/repo";
import { serveProjectHost } from "@/lib/site/project-host";
import { nothingHere } from "@/lib/review/gate";
import { isOwnSiteHost } from "@/lib/site/serve";

interface RouteContext {
  params: Promise<{ project: string; path: string[] }>;
}

/**
 * One request on a project's own address: its files, its lead form and the review surface,
 * all behind the project's general access. The host routing (lib/site/host-route.ts) sends
 * every default-address request here, so the sites bucket never needs public reads.
 */
async function serve(req: Request, ctx: RouteContext): Promise<Response> {
  const { project, path } = await ctx.params;
  // Serve only on the project's own host (<project>.<base-domain>), which the edge
  // preserves in Host. On the app origin a stored page's script would run same-origin
  // with the admin panel — stored XSS (same guard as the version address).
  if (!isOwnSiteHost(req, project)) return nothingHere();
  const found = await findActiveProjectBySlug(project.toLowerCase());
  // A deleted project and one that never was answer alike.
  if (!found) return nothingHere();
  return await serveProjectHost(req, found, path, `/api/site/${project}`);
}

export async function GET(req: Request, ctx: RouteContext): Promise<Response> {
  return await serve(req, ctx);
}

export async function POST(req: Request, ctx: RouteContext): Promise<Response> {
  return await serve(req, ctx);
}

export async function PATCH(req: Request, ctx: RouteContext): Promise<Response> {
  return await serve(req, ctx);
}

export async function DELETE(req: Request, ctx: RouteContext): Promise<Response> {
  return await serve(req, ctx);
}
