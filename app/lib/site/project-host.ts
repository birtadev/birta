// A project's own address and its custom domain, behind the project's general access: one
// entry for both routes, so neither address can answer differently. The review surface on
// these hosts works on the version standing on the project's address.

import { isProjectBlocked } from "@/lib/admin/state";
import { handleLeadSubmission, leadRefusalResponse, leadSubmitFormKey } from "@/lib/leads/intake";
import { canSeeMenu } from "@/lib/projects/roles";
import { activeVersion, type Project } from "@/lib/projects/repo";
import { projectScope, reviewViewerId } from "@/lib/review/access";
import { nothingHere } from "@/lib/review/gate";
import { isSignedIn } from "@/lib/review/viewer";
import { isSuspiciousSegment } from "@/lib/s3";
import {
  answerReview,
  gateSiteRequest,
  requestHost,
  unauthorized,
  withCookie,
  type SitePlace,
} from "@/lib/visibility/host";
import { passwordGuards } from "@/lib/visibility/password";

import { serveProjectFile, siteNotFound } from "./serve";
import { formUnavailable, siteUnavailable } from "./unavailable";

/** Open to anyone holding the address, with nothing to type. */
function openToAnyone(project: Project): boolean {
  return project.generalAccess === "link" && !passwordGuards(project);
}

/**
 * Serve one request on a project's address or custom domain. `routePrefix` is what the
 * edge put in front of the site's own path. On an instance of one address the
 * `place` names the site by its label and root, and `root` is what the widget calls
 * under — the root with the viewer key.
 */
export async function serveProjectHost(
  req: Request,
  project: Project,
  path: string[],
  routePrefix: string,
  place?: SitePlace,
  root = "",
): Promise<Response> {
  if (path.some(isSuspiciousSegment)) return siteNotFound();
  // A blocked project is unavailable to everyone, owner included: ahead
  // of the gate, so no grant or password is spent on an address that cannot open.
  if (await isProjectBlocked(project)) {
    const lead = req.method === "POST" && leadSubmitFormKey(path) !== null;
    return lead ? formUnavailable(req) : siteUnavailable(req);
  }
  const scope = projectScope(project.id);
  const gate = await gateSiteRequest(req, { project, kind: "project", scope }, path, routePrefix, place);
  if (gate.kind === "answer") return gate.response;
  const { viewer, review, setCookie } = gate;

  if (review !== null) {
    // Nothing on the address yet: nothing to review either.
    const version = await activeVersion(project);
    if (version === null) return viewer === null ? unauthorized() : nothingHere();
    return withCookie(await answerReview(req, review, version, viewer, project), setCookie);
  }

  if (req.method === "POST") {
    const formKey = leadSubmitFormKey(path);
    if (formKey === null) return siteNotFound();
    // A project with no live site is not taking leads — intake follows publication.
    if (project.activePublicationId === null) {
      return leadRefusalResponse({ code: "no_such_form", form: formKey });
    }
    // The lead's source is the address it was sent from: on an instance of one address the
    // site's own path, not the panel's host.
    const source = place === undefined ? requestHost(req) : `${requestHost(req)}${place.root}`;
    return withCookie(await handleLeadSubmission(req, project, formKey, source), setCookie);
  }

  const open = openToAnyone(project);
  const response = await serveProjectFile(req, project, path, {
    widget: viewer !== null && canSeeMenu(viewer.role, isSignedIn(viewer)),
    open,
    indexable: open && project.indexing,
    root,
    // An account let in on its cookie's signature alone is confirmed once the stored
    // file turns out to be a page; anyone else has no panel session to go stale.
    confirmPage: async () =>
      gate.confirmed || viewer === null || viewer.kind === "guest"
        ? true
        : (await reviewViewerId(req, scope)) !== null,
  });
  return withCookie(response, setCookie);
}
