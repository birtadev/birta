import { nothingHere } from "@/lib/review/gate";
import { isOwnSiteHost } from "@/lib/site/serve";
import { serveVersionHost } from "@/lib/site/version-host";

interface RouteContext {
  params: Promise<{ address: string; path: string[] }>;
}

/**
 * A version's own address. The edge proxies <uuid>.<base-domain>
 * here; directory paths arrive already rewritten to index.html.
 */
async function serve(req: Request, ctx: RouteContext): Promise<Response> {
  const { address, path } = await ctx.params;
  // Serve only on the version's own address (<uuid>.<base-domain>), which the edge
  // preserves in Host. On the app origin a published page's script would run
  // same-origin with the admin panel — stored XSS.
  if (!isOwnSiteHost(req, address.toLowerCase())) return nothingHere();
  return await serveVersionHost(req, { address, path, routePrefix: `/api/preview/${address}` });
}

export const GET = serve;
export const POST = serve;
export const PATCH = serve;
export const DELETE = serve;
