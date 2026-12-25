// The menu's access window: the same block the panel's Settings tab
// shows, read and changed from the site's own page.
//
// Every write goes through the core the panel's routes use (sharing-actions, invites,
// general-access, password, access-requests), so "the window and the block show the
// same thing and change together" holds by construction. The window answers with the
// whole block afresh after each write, and the widget redraws from that.
//
// This surface shares an origin with the site's own scripts (see lib/review/api.ts),
// so a script on the page can act here as whoever opened it, the owner included. The
// owner accepted that for the window, the password's value included: the owner sees and copies it here as in the panel.

import { looksLikeEmail } from "@/lib/admin/email-shape";
import { links } from "@/extensions/links";
import { DEFAULT_MEMBER_ROLE, nextRole, parseMemberRole, ROLE_ORDER, type MemberRole } from "@/lib/publish/projects-access";

import { getPublicBaseUrl, getSharingConfig } from "@/lib/config";
import { loadAccessBlock } from "@/lib/projects/access-block";
import { requestAccess, decideRequest, hasPendingRequest } from "@/lib/projects/access-requests";
import { allowGrantAttempt } from "@/lib/projects/access-rate-limit";
import { grantAccess } from "@/lib/projects/invites";
import { countLiveProjects, type Project } from "@/lib/projects/repo";
import { changeRoleByEmail, revokeMemberByEmail } from "@/lib/projects/sharing-actions";
import { projectAddressUrl } from "@/lib/notifications/links";
import { readGeneralAccessChange, setGeneralAccess } from "@/lib/visibility/general-access";
import { withinInviteRecipientCap } from "@/lib/projects/invite-recipients";
import { decryptPassword, setProjectPassword, type PasswordChange } from "@/lib/visibility/password";

import { json, sameOrigin } from "./api-shapes";
import { isOneAddressInstance } from "@/lib/site/addresses";

import { siteAccessPath } from "./gate";
import { reviewRefusal } from "./refusals";
import type { ReviewViewer } from "./viewer";

// Bodies here are a few short fields; anything larger is not a window's request.
const MAX_BODY_BYTES = 4096;

/** Who may do what in the window, from the viewer alone. */
function ownerOf(viewer: ReviewViewer): viewer is Extract<ReviewViewer, { kind: "member" }> {
  return viewer.kind === "member" && viewer.role === "owner";
}

/** The role the viewer holds here, as the window names it. */
function roleOf(viewer: ReviewViewer): MemberRole | "owner" {
  return viewer.role;
}

/** The role a "Request access" asks for by default: the next one up, if any. */
function nextUp(viewer: ReviewViewer): MemberRole | null {
  const role = roleOf(viewer);
  return role === "owner" ? null : nextRole(role);
}

/**
 * The window as this viewer may see it. The owner gets everything, the
 * password's value included; a member gets the list read-only; someone by link gets no list;
 * a guest additionally gets where to sign in from.
 */
async function windowState(req: Request, project: Project, viewer: ReviewViewer): Promise<Record<string, unknown>> {
  const common = {
    role: roleOf(viewer),
    access: project.generalAccess === "link" ? "link" : "invited",
    linkRole: project.linkRole === "comment" ? "comment" : "view",
    passwordOn: project.passwordOn,
    indexing: project.indexing,
    link: projectAddressUrl(project.slug),
    nextRole: nextUp(viewer),
  };
  if (viewer.kind === "guest") {
    // On an instance of one address a site is named by its label, not by the host.
    const host = isOneAddressInstance() ? project.slug : (req.headers.get("host") ?? "");
    // The widget sets `next` to the page it stands on, so sign-in brings the guest back
    // to the window rather than to the site's front page.
    return { ...common, signIn: new URL(siteAccessPath(host, "/", true), getPublicBaseUrl()).toString() };
  }
  if (viewer.kind === "account") {
    return { ...common, requestPending: await hasPendingRequest(project.id, viewer.userId) };
  }
  const block = await loadAccessBlock(project, viewer.role, viewer.userId);
  return {
    ...common,
    owner: { email: block.owner.email, name: block.owner.name, you: block.owner.userId === viewer.userId },
    members: block.members.map((m) => ({
      email: m.email,
      name: m.name,
      role: m.role,
      you: m.userId === viewer.userId,
    })),
    invites: block.invites.map((i) => ({ email: i.email, role: i.role })),
    requests: block.requests.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      currentRole: r.currentRole,
      requestedRole: r.requestedRole,
    })),
    requestPending: block.requestPending,
    // Kept after switching off too: switching on again starts from it.
    password: ownerOf(viewer) ? decryptPassword(project.passwordCipher) : null,
  };
}

/**
 * What the menu draws itself from: the viewer's role, the access label and,
 * for a reader with nothing of their own yet, where "Make your own page" leads.
 */
export async function menuDto(project: Project, viewer: ReviewViewer): Promise<Record<string, unknown>> {
  const access = project.generalAccess !== "link" ? "private" : project.passwordOn ? "password" : "link";
  return { role: roleOf(viewer), signedIn: viewer.kind !== "guest", access, makeOwn: await makeOwnLink(viewer) };
}

/**
 * Where the version lets a reader who owns no live project start one: a guest, who has
 * no account yet and meets the sign-in screen on the way, or someone who signed up only
 * to open this page. Null for anyone who already has a project, and on an own instance. Only the link travels — not the
 * count, nor anything else about the account — since page scripts read this answer too.
 */
async function makeOwnLink(viewer: ReviewViewer): Promise<string | null> {
  if (viewer.kind !== "guest" && (await countLiveProjects(viewer.userId)) > 0) return null;
  return links.makeOwnPage();
}

/** A small JSON object body, or null when it is anything else. */
async function readSmallBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return Object.fromEntries(Object.entries(value));
  } catch (_e: unknown) {
    return null;
  }
}

/** A refusal the widget words itself, by code. */
function refuse(code: string, status: number): Response {
  return json({ code }, status);
}

/** The password change a body asks for, or null when it is neither "off" nor "on with a value". */
function readPasswordChange(body: Record<string, unknown>): PasswordChange | null {
  if (body.on === false) return { on: false };
  if (body.on !== true || typeof body.password !== "string") return null;
  return { on: true, password: body.password };
}

/** The owner's invitation by email with a role, throttled like the panel field. */
async function invite(project: Project, ownerId: string, body: Record<string, unknown>): Promise<Response | Project> {
  const email = typeof body.email === "string" ? body.email.trim() : "";
  // One address, not a list: a mailer would read "a@x, b@y" as two recipients.
  if (!looksLikeEmail(email)) return refuse("no_email", 400);
  const role = parseMemberRole(body.role ?? DEFAULT_MEMBER_ROLE);
  if (role === null) return refuse("invalid_role", 400);
  const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX } = getSharingConfig();
  // The recipient cap records nothing, so checking it first keeps a refusal off the grant allowance.
  if (!(await withinInviteRecipientCap(ownerId, [email]))) return refuse("too_many_attempts", 429);
  if (!(await allowGrantAttempt(ownerId, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_GRANT_MAX))) return refuse("too_many_attempts", 429);
  const outcome = await grantAccess(project, email, role);
  if (outcome.kind === "own-project") return refuse("own_project", 409);
  if (outcome.kind === "already-granted") return refuse("already_granted", 409);
  if (outcome.kind === "already-invited") return refuse("already_invited", 409);
  return project;
}

/**
 * The owner's own writes: everything the window lets the owner change. A refusal, or the project
 * as it stands after the write — general access and the password change the row itself.
 */
async function ownerWrite(
  action: string,
  project: Project,
  ownerId: string,
  body: Record<string, unknown>,
): Promise<Response | Project | "unknown"> {
  switch (action) {
    case "invite":
      return await invite(project, ownerId, body);
    case "role": {
      const changed = await changeRoleByEmail(project, body.email, body.role);
      if (changed.kind === "invalid-role") return refuse("invalid_role", 400);
      return changed.kind === "changed" ? project : refuse("no_access", 404);
    }
    case "remove": {
      // The widget asks before it sends; this call is the confirmed one.
      const removed = await revokeMemberByEmail(project, body.email, true);
      return removed.kind === "revoked" ? project : refuse("no_access", 404);
    }
    case "general": {
      const change = readGeneralAccessChange({ access: body.access, linkRole: body.linkRole, indexing: body.indexing });
      if (change === "invalid") return refuse("invalid", 400);
      return (await setGeneralAccess(project, change)) ?? refuse("invalid", 404);
    }
    case "password": {
      const change = readPasswordChange(body);
      if (change === null) return refuse("invalid", 400);
      const saved = await setProjectPassword(project, change);
      if (saved === "too_short") return refuse("too_short", 400);
      return saved ?? refuse("invalid", 404);
    }
    case "decide": {
      const id = typeof body.id === "string" ? body.id : "";
      const declined = body.decision === "decline";
      const role = declined ? null : parseMemberRole(body.role);
      if (!declined && role === null) return refuse("invalid_role", 400);
      const decided = await decideRequest(project, id, role === null ? "decline" : { grant: role });
      return decided ? project : refuse("no_request", 404);
    }
    default:
      return "unknown";
  }
}

/**
 * "Request access" from the window: a signed-in non-owner asks for a role
 * above the one they hold. A guest is sent to sign in first by the widget, never here.
 */
async function askForMore(project: Project, viewer: ReviewViewer, body: Record<string, unknown>): Promise<Response | null> {
  if (viewer.kind === "guest") return refuse("sign_in", 401);
  if (viewer.role === "owner") return refuse("owner", 409);
  const asked = parseMemberRole(body.role ?? nextRole(viewer.role));
  if (asked === null || ROLE_ORDER.indexOf(asked) <= ROLE_ORDER.indexOf(viewer.role)) {
    return refuse("invalid_role", 400);
  }
  await requestAccess(project, viewer.userId, asked, viewer.role);
  return null;
}

/**
 * Route one `_review/access…` request; null when the shape is not one of the window's.
 * Reached before the review surface's own "may comment" gate: the view role uses the
 * window to ask for more.
 */
export async function handleAccessWindow(
  req: Request,
  segments: string[],
  project: Project,
  viewer: ReviewViewer,
): Promise<Response | null> {
  if (segments[0] !== "access" || segments.length > 2) return null;
  if (req.method === "GET" || req.method === "HEAD") {
    if (segments.length !== 1) return null;
    return json(req.method === "HEAD" ? null : await windowState(req, project, viewer));
  }
  if (req.method !== "POST" || segments.length !== 2) return null;
  if (!sameOrigin(req)) return reviewRefusal("bad_origin");
  const action = segments[1] ?? "";
  const body = await readSmallBody(req);
  if (body === null) return reviewRefusal("bad_request");

  if (action === "request") {
    const refused = await askForMore(project, viewer, body);
    return refused ?? json(await windowState(req, project, viewer));
  }
  // Every other action is the owner's; a role that changed under the open window is
  // told so, the way a remark is.
  if (!ownerOf(viewer)) return reviewRefusal("role_changed");
  const outcome = await ownerWrite(action, project, viewer.userId, body);
  if (outcome === "unknown") return null;
  if (outcome instanceof Response) return outcome;
  return json(await windowState(req, outcome, viewer));
}
