import { bannedRefusal } from "@/lib/admin/refusals";
import { NextResponse } from "next/server";

import { bodyValue, checkTagSet, createRejectionMessage, tagRefusalMessage } from "@/lib/publish";

import { getSharingConfig } from "@/lib/config";
import { projectAddress } from "@/lib/site/addresses";
import { events } from "@/extensions/events";
import { newProject } from "@/extensions/new-project";
import { namesOwnEmail, readCreateAccess } from "@/lib/projects/create-access";
import { grantAccessBatch } from "@/lib/projects/invites";
import { MAX_CREATE_EMAILS } from "@/lib/projects/access-limits";
import { allowCreateEmailsAttempt } from "@/lib/projects/access-rate-limit";
import { withinInviteRecipientCap } from "@/lib/projects/invite-recipients";
import { isUniqueViolation, uniqueViolationConstraint } from "@/lib/db/errors";
import { resolveOwner } from "@/lib/owner";
import { projectQuota } from "@/lib/limits";
import { projectLimitRefusal } from "@/lib/limits/refusals";
import { reportQuietly } from "@/lib/product-events/capture";
import { captureLimitHit, captureProjectCreated } from "@/lib/product-events/events";
import {
  checkProjectIcon,
  checkProjectName,
  checkProjectSlug,
  deriveSlug,
} from "@/lib/projects/name";
import {
  countLiveProjects,
  createProject,
  NAME_CONSTRAINT,
  type Project,
} from "@/lib/projects/repo";

/** Extract a trimmed string field from a parsed JSON body, or null when absent. */
function readField(body: unknown, key: string): string | null {
  const value = bodyValue(body, key);
  return typeof value === "string" ? value.trim() : null;
}

/**
 * Create a project for the caller. The owner is resolved from an admin session
 * (panel), so it is owner-scoped.
 *
 * Takes the free-form name and, optionally, the address. An address
 * that is not given is derived from the name, and the response says what it is.
 *
 * It also takes the general access, the role by link, indexing and
 * the people to invite with their roles, all optional. An email nobody uses yet is an
 * invitation; the creator's own email is refused before anything is created.
 *
 * What else a project may start from is the version's (extensions/new-project). It is
 * read after every refusal the form can fix and after the projects ceiling, which is
 * answered first whatever happened to the source, and before the project row exists. A
 * copy that fails after creation discards the project: no empty project appears.
 */
export async function POST(req: Request): Promise<Response> {
  const owner = await resolveOwner(req);
  if (!owner) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const ownerId = owner.userId;
  const banned = await bannedRefusal(ownerId);
  if (banned) return banned;

  let body: unknown;
  try {
    body = await req.json();
  } catch (_e: unknown) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const name = readField(body, "name");
  if (name === null) return NextResponse.json({ error: "Name is required." }, { status: 400 });
  const nameCheck = checkProjectName(name);
  if (!nameCheck.ok) {
    return NextResponse.json(
      { error: createRejectionMessage(nameCheck.reason), code: nameCheck.reason },
      { status: 400 },
    );
  }

  // The icon is optional: absent or blank takes the default; anything
  // else must be exactly one emoji, and a refusal creates nothing.
  const givenIcon = readField(body, "icon");
  const icon = givenIcon === null || givenIcon === "" ? undefined : givenIcon;
  if (icon !== undefined && !checkProjectIcon(icon).ok) {
    return NextResponse.json(
      { error: "A project icon must be exactly one emoji.", code: "icon_invalid" },
      { status: 400 },
    );
  }

  // Tags are optional: a set that breaks a rule creates nothing.
  const givenTags = bodyValue(body, "tags");
  let tags: string[] | undefined;
  if (givenTags !== undefined) {
    if (!Array.isArray(givenTags) || !givenTags.every((tag): tag is string => typeof tag === "string")) {
      return NextResponse.json({ error: "Pass tags: a list of tag texts." }, { status: 400 });
    }
    const checked = checkTagSet(givenTags);
    if (!checked.ok) {
      return NextResponse.json(
        { error: tagRefusalMessage(checked.code), code: checked.code },
        { status: 400 },
      );
    }
    tags = checked.tags;
  }

  // An explicitly given address is taken as typed (the rules below still apply);
  // otherwise it is derived. A blank one counts as not given — the panel always
  // sends the field, and an empty string is not a choice. A name that yields
  // nothing usable — an emoji-only one — is refused rather than turned into a guess.
  const given = readField(body, "slug");
  const slug = given === null || given === "" ? deriveSlug(name) : given;
  if (slug === "") {
    return NextResponse.json(
      { error: "Could not build a site address from that name.", code: "no_address" },
      { status: 400 },
    );
  }
  const check = checkProjectSlug(slug);
  if (!check.ok) {
    return NextResponse.json(
      { error: "Invalid site address.", code: check.reason },
      { status: 400 },
    );
  }

  const asked = readCreateAccess(body);
  if (asked === "access_invalid") {
    return NextResponse.json(
      {
        error: 'Access must be "invited" or "link", the role by link "view" or "comment", and indexing true or false.',
        code: "access_invalid",
      },
      { status: 400 },
    );
  }
  if (asked === "too_many_emails") {
    return NextResponse.json(
      { error: `Name at most ${MAX_CREATE_EMAILS} emails at once.`, code: "too_many_emails" },
      { status: 400 },
    );
  }
  if (asked === "emails_invalid") {
    return NextResponse.json(
      { error: "Invites must be a list of emails with a role each.", code: "emails_invalid" },
      { status: 400 },
    );
  }

  // Throttled on the same budget as sharing a project, and for the same reason: what
  // comes back tells an email with an account apart from one without. One slot per
  // ADDRESS, because that is what is disclosed: a request naming twenty of them is
  // twenty probes. Out of creation's own allowance, so a typo in a long list can be
  // fixed and resubmitted.
  // A creation reports who got in and who was passed over, not the spellings folded
  // into one address, so only the addresses themselves travel on from here.
  const { invites } = asked;
  if (invites.length > 0) {
    if (!(await withinInviteRecipientCap(ownerId, invites.map((i) => i.email)))) {
      return NextResponse.json(
        { error: "Too many people invited today. Please try again tomorrow.", code: "too_many_invited" },
        { status: 429 },
      );
    }
    const { ACCESS_GRANT_WINDOW_SECONDS, ACCESS_CREATE_MAX } = getSharingConfig();
    if (!(await allowCreateEmailsAttempt(ownerId, ACCESS_GRANT_WINDOW_SECONDS, ACCESS_CREATE_MAX, invites.length))) {
      return NextResponse.json(
        { error: "Too many attempts. Please try again in a moment.", code: "too_many" },
        { status: 429 },
      );
    }
  }

  // Checked BEFORE anything is created, so the form comes back with everything the
  // person typed still in it.
  if (await namesOwnEmail(ownerId, invites)) {
    return NextResponse.json(
      { error: "That is your own email: you own this project.", code: "own_email" },
      { status: 400 },
    );
  }

  // The common ceiling on projects, asked after the address is known to be
  // usable: a malformed request gets its own answer rather than "you are out of
  // sites". Counting and creating are not one step, so a burst of concurrent
  // creations can land one site over — the same softness the per-project lead window
  // has, and for the same reason: the check is a gate, not a transaction.
  const sites = await projectQuota(ownerId);
  if (!sites.allowed) {
    captureLimitHit(owner, { limit: "projects" });
    return NextResponse.json(
      { error: projectLimitRefusal(sites), code: "limit" },
      { status: 422 },
    );
  }

  // What the project starts with, when the form was opened from something.
  // Read now, before anything is created: a refusal leaves no project behind.
  const start = await newProject.content(body);
  if (start instanceof Response) return start;

  let created: Project;
  try {
    created = await createProject(ownerId, {
      name,
      slug,
      icon,
      tags,
      ...asked.settings,
    });
  } catch (e: unknown) {
    // Two unique constraints can fire here: a taken or frozen (soft-deleted)
    // address, and a name the owner already uses. They need different wording, so
    // the constraint decides which — and any other unique violation (including one
    // a driver reports without naming the constraint) reads as the address, the
    // answer this endpoint has always given.
    if (uniqueViolationConstraint(e) === NAME_CONSTRAINT) {
      return NextResponse.json(
        { error: "You already have a project with that name.", code: "name_taken" },
        { status: 409 },
      );
    }
    if (isUniqueViolation(e)) {
      return NextResponse.json(
        { error: "That site address is taken.", code: "taken" },
        { status: 409 },
      );
    }
    throw e;
  }

  // The copy comes before the grants: a grant emails the person a link to the project,
  // and an email cannot be taken back the way a discarded row can. A copy that fails
  // leaves nothing behind and the person is back in their filled-in form.
  const unfilled = await start?.fill(created, ownerId);
  if (unfilled) return unfilled;
  // Outside the catch above, deliberately: it maps unique violations to "that address
  // is taken", and a grant that failed for its own reasons would then report an
  // address collision for a project that has already been created — sending the owner
  // to rename and collide for real on the retry.
  const invited = invites.length === 0 ? [] : await grantAccessBatch(created, invites);
  // Deferred for the same reason the grant is out here: the count is only a label.
  reportQuietly(async () =>
    captureProjectCreated(owner, { projectCount: await countLiveProjects(ownerId), kept: start !== null }),
  );
  // A kept page no longer counts as a version or a publication: the
  // owner who only kept a page still gets the "publish with the Birta agent" email.
  events.ownerChanged(ownerId, { kind: "projects" });
  await start?.created(created, ownerId);
  return NextResponse.json(
    {
      name: created.name,
      slug: created.slug,
      address: projectAddress(created.slug),
      // What was STORED, not what was asked for — the client reports the answer.
      access: created.generalAccess,
      linkRole: created.linkRole,
      indexing: created.indexing,
      invited,
    },
    { status: 201 },
  );
}

