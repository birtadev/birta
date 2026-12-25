import { bannedRefusal } from "@/lib/admin/refusals";
import { panelSession } from "@/lib/owner";
import { roleInProject } from "@/lib/projects/access";
import { requestAccess } from "@/lib/projects/access-requests";
import { siteHostOf } from "@/lib/review/gate";
import { resolveSiteHost } from "@/lib/visibility/site-host";

interface RouteContext {
  params: Promise<{ host: string }>;
}

/**
 * "Request access" on the access request screen. The answer says
 * whether an email went out or one was already waiting; 409 when the person needs no
 * request any more — the screen then sends them back through the gate.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<Response> {
  const panel = await panelSession(req);
  if (panel === null) return Response.json({ code: "unauthorized" }, { status: 401 });
  const banned = await bannedRefusal(panel.userId);
  if (banned !== null) return banned;
  const host = siteHostOf(decodeURIComponent((await ctx.params).host));
  // The same answer for a host that names nothing as for a malformed one: this
  // endpoint must not tell anyone which addresses exist.
  if (host === null) return Response.json({ code: "not_found" }, { status: 404 });
  const target = await resolveSiteHost(host);
  if (target === null) return Response.json({ code: "not_found" }, { status: 404 });

  const role = await roleInProject(panel.userId, target.project);
  const byLink = target.kind === "project" && target.project.generalAccess === "link";
  if (role !== null || byLink) return Response.json({ code: "has_access" }, { status: 409 });
  const status = await requestAccess(target.project, panel.userId, null, null);
  return Response.json({ status });
}
