// Resolving the draft a change goes into, and the per-file rules it is held to. Shared by
// the online file tools and by the upload address, whose send has to be refused with
// exactly the reason and wording a per-file edit gets in the same situation — so both read
// from here rather than from two copies.

import {
  ALLOWED_SERVED_EXTENSIONS,
  ALLOWED_SOURCE_EXTENSIONS,
  extensionOf,
  isIgnored,
  needsExternalBuild,
  siteRootPrefix,
  unsafePathReason,
} from "@/lib/validation";
import { roleTooLowMessage } from "@/lib/publish";

import { getPublishConfig } from "@/lib/config";
import { projectForUser } from "@/lib/projects/access";
import { versionTarget, type VersionTarget } from "@/lib/projects/files";
import { findDraft, findVersionByNumber, type Project, type VersionRow } from "@/lib/projects/repo";
import { canEditContent } from "@/lib/projects/roles";

import {
  draftBuiltElsewhereRefusal,
  noSuchProject,
  reachableProject,
  type ToolText,
} from "./shared";

/**
 * Why a draft can't be changed, as a code from a closed list: the upload
 * answer carries it as a field, the tools only print the text.
 */
export type DraftRefusalReason =
  | "no_such_project"
  | "role_too_low"
  | "not_found"
  | "wrong_state"
  | "external_build";

/** A refusal to change the draft: the tool text plus the reason it names. */
export interface DraftRefusal extends ToolText {
  isError: true;
  reason: DraftRefusalReason;
}

/** A resolved project + target version, plus the storage handle every file operation needs. */
export interface Resolved {
  project: Project;
  target: VersionRow;
  storage: VersionTarget;
}

/** Tag a refusal's text with its reason. */
function refusal(text: ToolText, reason: DraftRefusalReason): DraftRefusal {
  return { text: text.text, isError: true, reason };
}

/** Narrow a resolution to its refusal. */
export function isRefusal(value: Resolved | DraftRefusal): value is DraftRefusal {
  return "isError" in value;
}

/** Resolve an owner's project and one of its versions by number (any status). */
export async function resolveVersion(
  ownerId: string,
  projectSlug: string,
  version: number,
): Promise<Resolved | DraftRefusal> {
  const project = await reachableProject(ownerId, projectSlug);
  if (!project) return refusal(await noSuchProject(ownerId, projectSlug), "no_such_project");
  const target = await findVersionByNumber(project.id, version);
  if (!target) {
    return {
      text: `No version ${version} in this project. Use list_versions to see them.`,
      isError: true,
      reason: "not_found",
    };
  }
  return { project, target, storage: versionTarget(project, target) };
}

/** Resolve to the draft: a mutation only applies to a version in the draft state. */
export async function resolveDraft(
  ownerId: string,
  projectSlug: string,
  version: number,
): Promise<Resolved | DraftRefusal> {
  // Writing the draft is the editing roles'; reads stay open to all.
  const hit = await projectForUser(ownerId, projectSlug);
  if (!hit) return refusal(await noSuchProject(ownerId, projectSlug), "no_such_project");
  if (!canEditContent(hit.role)) {
    return { text: roleTooLowMessage(), isError: true, reason: "role_too_low" };
  }
  const resolved = await resolveVersion(ownerId, projectSlug, version);
  if (isRefusal(resolved)) return resolved;
  if (resolved.target.status !== "draft") {
    const draft = await findDraft(resolved.project.id);
    const hint = draft
      ? `The editable draft is version ${draft.version} — pass that number.`
      : "There is no draft yet; create one with create_version.";
    return {
      text: `Version ${version} is published and can't be edited. ${hint}`,
      isError: true,
      reason: "wrong_state",
    };
  }
  // The draft itself was uploaded with a build: its site is the built
  // output, so a file written here would land outside the served set and never reach
  // the address the owner is looking at. Its own sentence, because nothing about this
  // version is live and a rollback would not unblock it.
  if (needsExternalBuild(resolved.target.siteRoot)) {
    return refusal(draftBuiltElsewhereRefusal(resolved.target.version), "external_build");
  }
  return resolved;
}

/**
 * Why a package path can't be stored, or null — reuses the shared package rules against
 * the version's site root: a file that will be served must be a web type, one outside the
 * site root may be any project source.
 */
export function packagePathProblem(path: string, siteRoot: string): string | null {
  const unsafe = unsafePathReason(path);
  if (unsafe) return `that path can't be used: ${unsafe}`;
  if (isIgnored(path)) return "that path is build/VCS junk or a secret and can't be stored";
  const rootPrefix = siteRootPrefix(siteRoot);
  const served = rootPrefix === "" || path.startsWith(rootPrefix);
  if (!served) {
    return ALLOWED_SOURCE_EXTENSIONS.has(extensionOf(path))
      ? null
      : "that file type isn't allowed in a site package";
  }
  if (!ALLOWED_SERVED_EXTENSIONS.has(extensionOf(path))) {
    return (
      "that file type isn't served on a site — every file of this version is part of the site, so " +
      "project code and configs have no place here"
    );
  }
  return null;
}

/**
 * Why content is over the per-file byte limit, or null when within it. The same
 * MAX_FILE_BYTES publish checks — enforced on write so an oversized file is
 * refused the moment it arrives, not only at publish.
 */
export function overFileLimitReason(bytes: Uint8Array): string | null {
  const { MAX_FILE_BYTES } = getPublishConfig();
  if (bytes.byteLength <= MAX_FILE_BYTES) return null;
  return `${bytes.byteLength} bytes is over the ${MAX_FILE_BYTES}-byte per-file limit`;
}
