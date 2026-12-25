// What every site host does before it serves anything: a project's address,
// its custom domain and a version's own address all answer the handshake, the password
// form and the access decision the same way, through here. The caller serves its
// own files afterwards; only where they come from differs.

import { pickBrowserLocale } from "@/lib/locale/negotiate";
import type { Project, VersionRow } from "@/lib/projects/repo";
import { REVIEW_PREFIX } from "@/lib/review/access";
import { handleAccessWindow } from "@/lib/review/access-window";
import { handleReviewRequest } from "@/lib/review/api";
import { reviewWidgetSource } from "@/lib/review/asset";
import { GUEST_HANDOFF_PARAM, nothingHere, PER_VIEWER_HEADERS, ROBOTS_HEADER, safeVersionPath } from "@/lib/review/gate";
import { reviewRefusal } from "@/lib/review/refusals";
import type { ReviewViewer } from "@/lib/review/viewer";

import { admit, type SiteTarget } from "./admit";
import { acceptGrant, toGate } from "./handshake";
import { browserKeyOf, issuePasswordCookie, passwordGuards, tryPassword } from "./password";
import { passwordScreen } from "./screens";

export type HostResolution =
  | { kind: "answer"; response: Response }
  | {
      kind: "in";
      viewer: ReviewViewer | null;
      // The path inside the review surface, or null for the site's own files.
      review: string[] | null;
      confirmed: boolean;
      setCookie: string | null;
    };

/** The host a request arrived on, folded and without its port. */
export function requestHost(req: Request): string {
  return (req.headers.get("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
}

/** The widget's own "stop asking": it knows this code and says so in the reader's words. */
export function unauthorized(): Response {
  return Response.json(
    { code: "unauthorized" },
    { status: 401, headers: { "X-Robots-Tag": ROBOTS_HEADER, ...PER_VIEWER_HEADERS } },
  );
}

/**
 * Attach a cookie minted for this request to whatever is going back. Built as a new
 * response rather than mutated: a Response's own headers are not ours to add to.
 */
export function withCookie(res: Response, cookie: string | null): Response {
  if (cookie === null) return res;
  const headers = new Headers(res.headers);
  headers.append("Set-Cookie", cookie);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** The page a request is for, as the password screen carries it onward. */
function pageOf(req: Request, routePrefix: string, path: string[]): string {
  const url = new URL(req.url);
  const inside = url.pathname.toLowerCase().startsWith(routePrefix.toLowerCase())
    ? url.pathname.slice(routePrefix.length)
    : `/${path.join("/")}`;
  return safeVersionPath(`${inside === "" ? "/" : inside}${url.search}`);
}

/**
 * Where a site sits as the browser sees it: on its own host the reference is
 * that host and the root is empty; on an instance of one address the reference is the
 * site's label and the root the path in front of the site's own (`/s/<project>`).
 */
export interface SitePlace {
  ref: string;
  root: string;
}

/** A redirect to the page asked for, its guest handoff mark taken out of the query. */
function withoutHandoff(req: Request, routePrefix: string, path: string[], root: string): Response {
  // A relative base only to parse the page; the Location stays a path on this host.
  const page = new URL(pageOf(req, routePrefix, path), "https://site.invalid");
  page.searchParams.delete(GUEST_HANDOFF_PARAM);
  return new Response(null, {
    status: 303,
    headers: { Location: `${root}${page.pathname}${page.search}`, "Cache-Control": "private, no-store" },
  });
}

/** The posted form, or null when the body is not one. */
async function readForm(req: Request): Promise<FormData | null> {
  try {
    return await req.formData();
  } catch (_error: unknown) {
    return null;
  }
}

/**
 * The password form's answer: on to the page with the browser's memory
 * of the password, or the screen again with what went wrong.
 */
async function answerPassword(req: Request, target: SiteTarget, place: SitePlace): Promise<Response> {
  const { root } = place;
  const form = await readForm(req);
  const given = form?.get("password");
  const asked = form?.get("next");
  const next = safeVersionPath(typeof asked === "string" ? asked : "/");
  // Nothing to type a password for any more — switched off since the screen was drawn.
  if (!passwordGuards(target.project)) {
    return new Response(null, { status: 303, headers: { Location: `${root}${next}`, ...PER_VIEWER_HEADERS } });
  }
  const locale = pickBrowserLocale(req.headers.get("accept-language"));
  if (typeof given !== "string" || given === "") {
    return passwordScreen(locale, place, next, { kind: "wrong" }, 401);
  }
  const outcome = await tryPassword(target.project, browserKeyOf(req), given);
  if (outcome.kind === "wrong") return passwordScreen(locale, place, next, outcome, 401);
  if (outcome.kind === "paused") return passwordScreen(locale, place, next, outcome, 429);
  return new Response(null, {
    status: 303,
    headers: { Location: `${root}${next}`, "Set-Cookie": issuePasswordCookie(target.project), ...PER_VIEWER_HEADERS },
  });
}

/**
 * Decide one request at a site host. `routePrefix` is what the edge put in front of
 * the site's path (lib/visibility/handshake.ts toGate).
 */
export async function gateSiteRequest(
  req: Request,
  target: SiteTarget,
  path: string[],
  routePrefix: string,
  place: SitePlace = { ref: requestHost(req), root: "" },
): Promise<HostResolution> {
  const review = path[0] === REVIEW_PREFIX ? path.slice(1) : null;
  const host = place.ref;
  const only = review?.length === 1 ? review[0] : null;

  // The one endpoint reachable without the cookie: it is what hands the cookie out.
  // Only on a GET — a browser follows the panel's redirect with one, and anything else
  // reaching here would spend the grant outside the handshake it belongs to.
  if (only === "grant" && req.method === "GET") {
    return { kind: "answer", response: await acceptGrant(req, host, target.scope, place.root) };
  }
  // The password form, reachable without access for the same reason.
  if (only === "password" && req.method === "POST" && target.kind === "project") {
    return { kind: "answer", response: await answerPassword(req, target, place) };
  }

  const admission = await admit(req, target, review !== null);
  switch (admission.kind) {
    case "identify":
      return { kind: "answer", response: toGate(req, host, routePrefix, path) };
    case "password": {
      if (review !== null) return { kind: "answer", response: reviewRefusal("access_lost") };
      const locale = pickBrowserLocale(req.headers.get("accept-language"));
      const screen = passwordScreen(locale, place, pageOf(req, routePrefix, path), null, 401);
      return { kind: "answer", response: withCookie(screen, admission.setCookie) };
    }
    case "refuse": {
      if (review === null) return { kind: "answer", response: nothingHere() };
      // A widget whose reader had access learns it went away, and reloads into the
      // screen opening the address afresh would show.
      return { kind: "answer", response: admission.held ? reviewRefusal("access_lost") : unauthorized() };
    }
    case "in":
      // Sent once more to the same page without the handoff's mark, so no reader keeps
      // it in the address bar — a guest by link with no menu has no widget to drop it.
      if (admission.handoffSpent) {
        return { kind: "answer", response: withCookie(withoutHandoff(req, routePrefix, path, place.root), admission.setCookie) };
      }
      return { kind: "in", viewer: admission.viewer, review, confirmed: admission.confirmed, setCookie: admission.setCookie };
  }
}

// The widget script may sit in the browser, but every use asks first — the same rule
// as a version's own assets, since a deploy changes it under an open page.
const WIDGET_CACHE = "private, no-cache";

/**
 * The review surface at a site host: the widget's script, and everything the widget
 * asks for about `version` — the one on the project's address, or the one whose own
 * address this is.
 */
export async function answerReview(
  req: Request,
  review: string[],
  version: VersionRow,
  viewer: ReviewViewer | null,
  project: Project,
): Promise<Response> {
  // Signing a remark needs a name, and a visitor has none.
  if (viewer === null) return unauthorized();
  if (review.length === 1 && review[0] === "widget.js" && req.method === "GET") {
    return new Response(reviewWidgetSource(), {
      headers: {
        "Content-Type": "text/javascript; charset=utf-8",
        "X-Robots-Tag": ROBOTS_HEADER,
        // The same bytes for every viewer — nothing per-viewer is in it; that all
        // arrives from _review/state.
        "Cache-Control": WIDGET_CACHE,
        Vary: PER_VIEWER_HEADERS.Vary,
      },
    });
  }
  // The menu's access window answers before the review surface's own role gate: the
  // view role uses it to ask for more.
  if (review[0] === "access") return (await handleAccessWindow(req, review, project, viewer)) ?? nothingHere();
  return (await handleReviewRequest(req, review, version, viewer, project)) ?? nothingHere();
}
