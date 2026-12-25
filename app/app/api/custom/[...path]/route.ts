import { findActiveDomainProject } from "@/lib/domains/repo";
import { serveProjectHost } from "@/lib/site/project-host";
import { nothingHere } from "@/lib/review/gate";
import { hostOf } from "@/lib/site/serve";

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

/**
 * One request on the owner's own domain: the same as on the project's
 * standard address, general access included. Custom-domain hosts carry no project
 * label, so the host routing sends every request here with the Host preserved, and the
 * domain is resolved to its project from the DB. Resolving by Host also host-binds the
 * content: the admin origin maps to no active domain, so a stored page can never run on
 * it (stored-XSS guard).
 */
async function serve(req: Request, ctx: RouteContext): Promise<Response> {
  const host = hostOf(req).toLowerCase();
  if (host === "") return nothingHere();
  const hit = await findActiveDomainProject(host);
  if (!hit) return nothingHere();
  const { path } = await ctx.params;
  return await serveProjectHost(req, hit.project, path, "/api/custom");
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
