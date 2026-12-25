// A version's or the draft's own address, served on its own host or,
// on an instance of one address, under /v/<version>.

import { isProjectBlocked } from "@/lib/admin/state";
import { formUnavailable, siteUnavailable } from "@/lib/site/unavailable";
import { isMarkdownPath } from "@/lib/validation";

import { getS3Config } from "@/lib/config";
import { entryDocumentPage, folderRedirect, markdownEntryFor } from "@/lib/documents/paths";
import { renderStoredDocument } from "@/lib/documents/render";
import { handleLeadSubmission, leadSubmitFormKey } from "@/lib/leads/intake";
import type { Project, VersionRow } from "@/lib/projects/repo";
import { findDeletedVersionProject, findPublicationByToken } from "@/lib/projects/version-lookup";
import { parseVersionAddress } from "@/lib/projects/version-address";
import {
  contentTypeFor,
  etagMatches,
  getS3Client,
  isSuspiciousSegment,
  statOrNull,
  versionPrefix,
} from "@/lib/s3";
import { REVIEW_PREFIX, reviewViewerClaim, reviewViewerId, versionScope } from "@/lib/review/access";
import { reviewRefusal } from "@/lib/review/refusals";
import { MAX_INJECTED_BYTES } from "@/lib/html-inject";
import { injectReviewWidget } from "@/lib/review/asset";
import { nothingHere, PER_VIEWER_HEADERS, ROBOTS_HEADER } from "@/lib/review/gate";
import { platformIconFallback } from "@/lib/site/platform-icon";
import { keepUnderRoot } from "@/lib/site/root-shim";
import { countVisit } from "@/lib/site/serve";
import { isNavigation } from "@/lib/visibility/admit";
import { toGate } from "@/lib/visibility/handshake";
import {
  answerReview,
  gateSiteRequest,
  requestHost,
  unauthorized,
  withCookie,
  type HostResolution,
  type SitePlace,
} from "@/lib/visibility/host";

/**
 * Where a version's request arrived: its label, the path inside it, what
 * precedes that path in the request line, and — on an instance of one address — the
 * site's place and the root the widget calls under.
 */
export interface VersionRequest {
  address: string;
  path: string[];
  routePrefix: string;
  place?: SitePlace;
  root?: string;
}

// Everything on a version address that is not a cacheable asset answers with the one
// shared pair (lib/review/gate.ts): never stored, and never keyed on the URL alone,
// because the same URL is a page for a member and a refusal for everyone else.

// Assets may sit in the MEMBER'S OWN browser, but every use asks first. A draft keeps
// its address while the agent rewrites the files behind it, so a window in which the
// browser does not even ask would show the owner a page built from the stylesheet of
// a minute ago — and they would report a bug that is not there. no-cache still gets
// the cheap answer: the ETag below turns nearly every ask into a 304.
const ASSET_CACHE = "private, no-cache";

type Resolution =
  | { kind: "answer"; response: Response }
  | { kind: "ready"; project: Project; version: VersionRow; gate: Extract<HostResolution, { kind: "in" }>; path: string[] };

/**
 * The gate every method shares: the host guard, the version lookup and the access
 * decision. Version and draft addresses open for members only, and an
 * address of the old shape — or one that never named anything — answers "nothing
 * here".
 */
async function resolve(req: Request, at: VersionRequest): Promise<Resolution> {
  const { address, path, routePrefix, place } = at;
  const review = path[0] === REVIEW_PREFIX ? path.slice(1) : null;
  const refuse = (): Resolution => ({
    kind: "answer",
    response: review !== null ? unauthorized() : nothingHere(),
  });

  // The caller has bound the request to the version's own address, or to its path on
  // an instance of one address, where the page runs in the browser's sandbox.
  const host = place?.ref ?? requestHost(req);
  const label = address.toLowerCase();
  if (path.some(isSuspiciousSegment)) return refuse();

  const parsed = parseVersionAddress(label);
  if (parsed === null) return refuse();
  const scope = versionScope(parsed.token);
  const hit = await findPublicationByToken(parsed.token);
  if (hit === null) {
    // A version gone while its page is still open — a discarded draft — refuses a
    // write as any version that stopped being actual does. Only for a
    // cookie issued for this very version.
    if (review !== null && req.method !== "GET" && reviewViewerClaim(req, scope) !== null) {
      return { kind: "answer", response: reviewRefusal("version_closed") };
    }
    // A version deleted out of a live project's history: the panel gate decides who
    // sees "this version was deleted" and who signs in or asks for access first.
    if (isNavigation(req) && (await findDeletedVersionProject(label)) !== null) {
      return { kind: "answer", response: toGate(req, host, routePrefix, path) };
    }
    return refuse();
  }

  // A blocked project's versions are unavailable to everyone, owner included, and its
  // review surface with them — ahead of the gate, which would
  // otherwise spend the reader's one handoff on a page that cannot open.
  if (await isProjectBlocked(hit.project)) {
    // A form on an open page reads JSON, as on the project's address.
    const lead = req.method === "POST" && leadSubmitFormKey(path) !== null;
    return { kind: "answer", response: lead ? formUnavailable(req) : siteUnavailable(req) };
  }

  const gate = await gateSiteRequest(
    req,
    { project: hit.project, kind: "version", scope },
    path,
    routePrefix,
    place,
  );
  if (gate.kind === "answer") return gate;
  return { kind: "ready", project: hit.project, version: hit.version, gate, path };
}

/** Stream one stored file of the version, injecting the widget into its pages. */
async function serveFile(
  req: Request,
  project: Project,
  version: VersionRow,
  path: string[],
  confirmed: boolean,
  root: string,
): Promise<Response> {
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const rel = path.join("/");
  let served = rel;
  let file = sites.file(`${versionPrefix(project.slug, version.token)}${served}`);
  let stat = await statOrNull(file);
  // A folder with no index.html opens its index.md.
  const entry = stat === null ? markdownEntryFor(rel) : null;
  if (entry !== null) {
    served = entry;
    file = sites.file(`${versionPrefix(project.slug, version.token)}${served}`);
    stat = await statOrNull(file);
  }
  // A version that ships no icon of its own previews with the platform's, so a draft
  // is reviewed with the icon it will be served with once it is published. Only someone
  // the version is open to gets here (the gate above answers everyone else), so this
  // cannot say whether an address exists.
  if (stat === null) {
    const redirect = await folderRedirect(
      req,
      path,
      async (key) =>
        (await statOrNull(sites.file(`${versionPrefix(project.slug, version.token)}${key}`))) !== null,
    );
    if (redirect !== null) return redirect;
    const icon = platformIconFallback(rel, {
      "X-Robots-Tag": ROBOTS_HEADER,
      ...PER_VIEWER_HEADERS,
    });
    return icon ?? nothingHere();
  }

  // A markdown document is served as the page the product draws for it,
  // so everything below — the session check and the widget — treats it as one.
  const document = isMarkdownPath(served);
  const type = document ? "text/html; charset=utf-8" : contentTypeFor(rel);
  if (!type.startsWith("text/html")) return serveAsset(req, file, stat, type);

  // A page is where the panel session is confirmed. An asset never is: it is only ever
  // fetched for a page that was, and a page load pulls dozens of them — asking about
  // the session once per image would double the queries behind every version opened.
  if (!confirmed && (await reviewViewerId(req, versionScope(version.token))) === null) {
    return nothingHere();
  }
  // A page of a version or the draft is a visit to the project like any other.
  countVisit(req, project.slug, project.id);

  const headers = {
    "Content-Type": type,
    "X-Robots-Tag": ROBOTS_HEADER,
    ...PER_VIEWER_HEADERS,
  };
  // Nothing to inject into a body nobody will read: Next answers HEAD through here and
  // discards what comes back, so buffering the page and splicing it would be work for
  // a response that is only its headers.
  if (req.method === "HEAD") return new Response(null, { headers });
  if (document) {
    // A folder's start document is one page at the folder and at ".../index.md"; the
    // widget is told which address its remarks live under.
    // Opened through the fallback, the folder's index.html is already known to be absent.
    const reviewPage = await entryDocumentPage(served, async (html) =>
      entry !== null
        ? false
        : (await statOrNull(sites.file(`${versionPrefix(project.slug, version.token)}${html}`))) !== null,
    );
    const page = await renderStoredDocument(
      {
        identity: `${versionPrefix(project.slug, version.token)}${served}:${stat.etag}`,
        path: served,
        read: async () => new Uint8Array(await file.arrayBuffer()),
      },
      reviewPage ?? undefined,
    );
    return new Response(
      keepUnderRoot(injectReviewWidget(new TextEncoder().encode(page), root), root),
      { headers },
    );
  }
  // Pages are read whole rather than streamed, because the widget has to go inside
  // them. Only up to a point: past it the thing is not a page anybody reads, and
  // holding it in memory per request would be the expensive half of a request the
  // owner can make forty times over while one page loads.
  if (stat.size > MAX_INJECTED_BYTES) return new Response(file.stream(), { headers });
  const page = new Uint8Array(await file.arrayBuffer());
  return new Response(keepUnderRoot(injectReviewWidget(page, root), root), { headers });
}

/**
 * One of the version's own static files. Held in the member's browser for a short
 * while but always checkable: a draft keeps its address while the agent rewrites its
 * files, so a stylesheet nobody could revalidate would be reviewed stale.
 */
function serveAsset(
  req: Request,
  file: Bun.S3File,
  stat: Bun.S3Stats,
  type: string,
): Response {
  const headers = {
    "Content-Type": type,
    "X-Robots-Tag": ROBOTS_HEADER,
    "Cache-Control": ASSET_CACHE,
    Vary: PER_VIEWER_HEADERS.Vary,
    ETag: stat.etag,
    "Last-Modified": stat.lastModified.toUTCString(),
  };
  if (etagMatches(req.headers.get("if-none-match"), stat.etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(file.stream(), { headers });
}

/**
 * One request on a version's or the draft's own address: its files
 * to the project's members, a lead posted by a form on it — taken into the project's
 * leads like one from its address — and the review surface the page's widget
 * talks to, editing and deleting one's own remark included.
 */
export async function serveVersionHost(req: Request, at: VersionRequest): Promise<Response> {
  const resolution = await resolve(req, at);
  if (resolution.kind === "answer") return resolution.response;
  const { project, version, gate, path } = resolution;
  if (req.method === "GET" || req.method === "HEAD") {
    if (gate.review !== null) {
      return withCookie(await answerReview(req, gate.review, version, gate.viewer, project), gate.setCookie);
    }
    return withCookie(await serveFile(req, project, version, path, gate.confirmed, at.root ?? ""), gate.setCookie);
  }
  if (req.method === "POST" && gate.review === null) {
    const formKey = leadSubmitFormKey(path);
    if (formKey === null) return nothingHere();
    const source = at.place === undefined ? requestHost(req) : `${requestHost(req)}${at.place.root}`;
    return await handleLeadSubmission(req, project, formKey, source);
  }
  if (gate.review === null) return nothingHere();
  return await answerReview(req, gate.review, version, gate.viewer, project);
}
