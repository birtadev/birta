import { hosts } from "@/extensions/hosts";
import { findActiveDomainProject } from "@/lib/domains/repo";
import { panelHost, sitesDomain } from "@/lib/site/addresses";
import { resolveSiteHost } from "@/lib/visibility/site-host";

/**
 * Whether a host under the sites domain names something that opens: the domain itself
 * and its www (they lead to the panel), a project or a version. A
 * server in front of a self-hosted instance asks for each of them, since it has no
 * wildcard certificate.
 */
async function sitesDomainHostOpens(host: string, base: string): Promise<boolean> {
  if (host === base || host === `www.${base}`) return true;
  const label = host.slice(0, -(base.length + 1));
  return (await hosts.opens(label)) ?? (await resolveSiteHost(host)) !== null;
}

/**
 * On-demand TLS gate. The server in front of the app calls this with
 * `?domain=<host>` before issuing a certificate; a 2xx allows it. A custom domain
 * qualifies only once connected and verified — the abuse guard for on-demand TLS —
 * and a host under the sites domain only when it names something that opens.
 * No auth: the server in front asks it over the local address and does not pass the
 * path on from outside (docs/deploy.md).
 */
export async function GET(req: Request): Promise<Response> {
  const domain = new URL(req.url).searchParams.get("domain")?.toLowerCase();
  if (!domain) return new Response("missing domain", { status: 400 });

  const base = sitesDomain();
  const allowed =
    (base !== null && (domain === base || domain.endsWith(`.${base}`))
      ? await sitesDomainHostOpens(domain, base)
      : (await findActiveDomainProject(domain)) !== null) ||
    // The panel's own host, which a server with no fixed certificate asks about too.
    domain === panelHost();
  if (!allowed) return new Response("not allowed", { status: 403 });
  return new Response("ok", { status: 200 });
}
