import { panelPath } from "@/lib/panel/path";
import { isBanned } from "@/lib/admin/state";
import { pickBrowserLocale } from "@/lib/locale/negotiate";
import { parseLocale } from "@/lib/locale/locales";
import { projectAddressUrl } from "@/lib/notifications/links";
import { panelSession } from "@/lib/owner";
import { roleInProject } from "@/lib/projects/access";
import { handshakeKeepsFailing, issueGrant, issueGuestHandoff } from "@/lib/review/access";
import {
  cookieRefused,
  nothingHere,
  PER_VIEWER_HEADERS,
  siteAccessPath,
  siteGrantUrl,
  siteGuestUrl,
  siteHostOf,
} from "@/lib/review/gate";
import { viewerLocale } from "@/lib/review/repo";
import { versionDeletedScreen } from "@/lib/visibility/screens";
import { resolveSiteHost } from "@/lib/visibility/site-host";

interface RouteContext {
  params: Promise<{ host: string }>;
}

/** Redirect with nothing cached and no referrer, so a grant never leaks onward. */
function bounce(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, ...PER_VIEWER_HEADERS, "Referrer-Policy": "no-referrer" },
  });
}

/**
 * The panel-side gate to a site host. The site host lives
 * on another registrable domain and cannot read the panel's session, so every reader
 * it does not know passes through here once, on the origin that holds the session:
 *
 *   not signed in, project address open by link → back as a guest, with a handoff;
 *   not signed in otherwise → sign-in, returning here;
 *   a member or the owner, or anyone signed in on a project address open by link → a
 *     one-time grant the site host turns into its own cookie;
 *   signed in without access → the access request screen;
 *   a deleted version, for someone with access → "this version was deleted".
 *
 * Only a browser session counts here; an agent's credential is not accepted.
 */
export async function GET(req: Request, ctx: RouteContext): Promise<Response> {
  const { host: raw } = await ctx.params;
  const host = siteHostOf(decodeURIComponent(raw));
  if (host === null) return nothingHere();
  const query = new URL(req.url).searchParams;
  const next = query.get("next");
  const target = await resolveSiteHost(host);
  if (target === null) return nothingHere();

  const panel = await panelSession(req);
  if (panel === null) {
    // `signin` is a member asking to sign in from the password screen: no guest.
    const asGuest = target.kind === "project" && target.project.generalAccess === "link";
    if (asGuest && query.get("signin") !== "1") {
      return bounce(siteGuestUrl(host, issueGuestHandoff(target.scope), next));
    }
    return bounce(`/login?returnTo=${encodeURIComponent(siteAccessPath(host, next))}`);
  }

  // A banned person is sent to the panel, which shows them only the ban page.
  if (await isBanned(panel.userId)) return bounce(panelPath());

  const role = await roleInProject(panel.userId, target.project);
  const requestPage = `/access/${encodeURIComponent(host)}`;
  if (target.kind === "deleted") {
    if (role === null) return bounce(requestPage);
    const stored = await viewerLocale(panel.userId);
    const locale = stored === null ? pickBrowserLocale(req.headers.get("accept-language")) : parseLocale(stored);
    return versionDeletedScreen(locale, projectAddressUrl(target.project.slug));
  }

  // The role by link opens the project's address only — never a version.
  const byLink = target.kind === "project" && target.project.generalAccess === "link";
  if (role === null && !byLink) return bounce(requestPage);

  // Back again after completing this handshake twice over: it works, and the cookie
  // is not being kept, so another grant would only send this browser round once more.
  if (await handshakeKeepsFailing(panel.sessionId, target.scope)) return cookieRefused();
  // The grant carries this session onward, so the access it opens ends when it does.
  const grant = issueGrant(target.scope, panel.userId, panel.sessionId);
  return bounce(siteGrantUrl(host, grant, next));
}
