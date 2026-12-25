// Taking a lead from a published site. One core behind every address a
// site answers on — the standard one, a connected domain — so the two cannot accept
// different submissions; each caller only resolves which project it is serving.
//
// This is an untrusted input on a public path: the body is read under a size
// ceiling, the form is found by an exact key comparison, and every value is checked
// against the field that declared it before anything is stored. What is stored is a
// snapshot, so a later change to the form never rewrites a lead.

import { NextResponse } from "next/server";

import {
  LEAD_SUBMIT_PREFIX,
  type LeadEntry,
  type LeadForm,
  type LeadFormField,
  type LeadIntakeLimits,
  type LeadValue,
  type LeadValueLimits,
} from "@/lib/publish";

import { clientIp, dayKey, visitorHash } from "@/lib/analytics/visitor";
import { getAnalyticsConfig } from "@/lib/config";
import { enqueueLead } from "@/lib/notifications/queue";
import { reportQuietly } from "@/lib/product-events/capture";
import { captureLeadReceived } from "@/lib/product-events/events";
import { readBoundedJson } from "@/lib/request-body";
import { noteLead } from "@/lib/webhooks/deliver";
import { WEBHOOK_MARK } from "@/lib/webhooks/send";

import { readForm } from "./forms";
import { countLeadsSince, hasEarlierLead, insertLead } from "./lead-repo";
import { leadIntakeLimits } from "./limits";
import { allowLeadSubmission } from "./rate-limit";
import {
  leadRefusalField,
  leadRefusalMessage,
  leadRefusalStatus,
  type LeadRefusal,
} from "./refusals";
import { checkValue, isBlank } from "./values";

// The reserved path itself comes from @/lib/publish: get_form documents it to the
// agent that writes the markup, so the address it is told to submit to and the address
// this recognises have to be one string.

/** The form key a site path submits to, or null when the path is not a submission. */
export function leadSubmitFormKey(path: string[]): string | null {
  if (path.length !== 2 || path[0] !== LEAD_SUBMIT_PREFIX) return null;
  const key = path[1];
  return key === undefined || key === "" ? null : key;
}

// The project as intake needs it: the id to store against, the address that keys
// the anonymous visitor token (the slug never changes, unlike the name), and the
// owner an accepted lead is reported against — the visitor has no account and none
// is invented for them.
export interface IntakeProject {
  id: string;
  slug: string;
  userId: string;
}

/** The answer to a refused submission: the rule that broke, in a form an agent can map. */
export function leadRefusalResponse(refusal: LeadRefusal): NextResponse {
  const field = leadRefusalField(refusal);
  return NextResponse.json(
    {
      error: leadRefusalMessage(refusal),
      code: refusal.code,
      ...(field === null ? {} : { field }),
    },
    { status: leadRefusalStatus(refusal) },
  );
}

// A submission body after parsing: keys of the visitor's own making, values unknown.
type Submission = Record<string, unknown>;

/**
 * Read one submitted property. Own properties only: a field may legitimately be
 * keyed "constructor" or "toString", and reading through the prototype chain would
 * hand back an inherited function as if the visitor had submitted it.
 */
function prop(source: Submission, key: string): unknown {
  return Object.hasOwn(source, key) ? source[key] : undefined;
}

type BodyRead = { ok: true; body: Submission } | { ok: false; refusal: LeadRefusal };

/** True when the parsed body is a JSON object — an array or a literal carries no keys. */
function isSubmission(value: unknown): value is Submission {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The submission body, under the size ceiling. The bounded read itself lives in
 * lib/request-body.ts — shared with the review surface — and this maps its
 * outcomes onto the refusals a submitter gets back.
 */
async function readSubmission(req: Request, limits: LeadIntakeLimits): Promise<BodyRead> {
  const read = await readBoundedJson(req, limits.bodyMaxBytes);
  if (read.kind === "too-large") {
    return { ok: false, refusal: { code: "payload_too_large", limit: limits.bodyMaxBytes } };
  }
  if (read.kind === "unreadable" || !isSubmission(read.value)) {
    return { ok: false, refusal: { code: "invalid_body" } };
  }
  return { ok: true, body: read.value };
}

type MatchResult = { ok: true; fields: LeadEntry[] } | { ok: false; refusal: LeadRefusal };

/**
 * The labels the picked options carried, by value — frozen into the snapshot so the
 * owner keeps reading the words the visitor chose from even if the option is
 * relabelled or the form is deleted. Only the picked ones: a lead is not a copy of
 * the form.
 */
function pickedOptionLabels(
  field: LeadFormField,
  value: LeadValue,
): { optionLabels?: Record<string, string> } {
  if (field.options === undefined) return {};
  const picked = Array.isArray(value) ? value : [String(value)];
  const labels: Record<string, string> = {};
  for (const option of field.options) {
    if (option.label !== undefined && picked.includes(option.value)) {
      labels[option.value] = option.label;
    }
  }
  return Object.keys(labels).length === 0 ? {} : { optionLabels: labels };
}

/**
 * Match a submission against the declared form: nothing undeclared may arrive,
 * every required field must, and every value must fit the type it was declared
 * with. Undeclared keys are checked first — they mean the markup and the contract
 * disagree, which is the mismatch worth reporting before anything else.
 *
 * `now` is the day the submission arrived, which a date field's window is measured
 * from; it is passed in rather than read here so the rules stay pure and testable.
 */
function matchSubmission(
  form: LeadForm,
  body: Submission,
  limits: LeadValueLimits,
  now: Date,
): MatchResult {
  const declared = new Set(form.fields.map((field) => field.key));
  for (const key of Object.keys(body)) {
    if (!declared.has(key)) return { ok: false, refusal: { code: "unknown_field", field: key } };
  }

  const fields: LeadEntry[] = [];
  // In declaration order, so a lead's card reads the way the form on the site does.
  for (const field of form.fields) {
    const raw = prop(body, field.key);
    if (isBlank(raw)) {
      if (field.required) {
        return { ok: false, refusal: { code: "missing_field", field: field.key } };
      }
      // An optional field nobody filled in simply does not reach the lead.
      continue;
    }
    const checked = checkValue(field, raw, limits, now);
    if (!checked.ok) return { ok: false, refusal: checked.refusal };
    fields.push({
      key: field.key,
      type: field.type,
      // The label of this moment: the lead keeps the words it arrived under even
      // if the form is retitled later.
      ...(field.label === undefined ? {} : { label: field.label }),
      value: checked.value,
      ...pickedOptionLabels(field, checked.value),
    });
  }
  return { ok: true, fields };
}

/**
 * The anonymous token the per-visitor window counts. The same construction the
 * visit counter uses, on the address alone: a salted hash that cannot be reversed and is
 * scoped to the site, so one person's submissions on two sites never correlate. The
 * user agent is left out — a sender writes it, and a new one each time would be a new
 * window each time.
 */
function visitorToken(req: Request, slug: string): string {
  const { ANALYTICS_SALT, ANALYTICS_TIMEZONE } = getAnalyticsConfig();
  const day = dayKey(new Date(), ANALYTICS_TIMEZONE);
  return visitorHash(clientIp(req), "", day, slug, ANALYTICS_SALT);
}

export type IntakeOutcome = { kind: "accepted" } | { kind: "refused"; refusal: LeadRefusal };

/**
 * Take one submission for a project's declared form. The per-visitor window comes
 * first: it needs neither the database nor the body, so a flood is turned away before
 * anything is buffered or queried. Every attempt counts against that window,
 * whatever it turns out to be wrong about — a caller that keeps sending malformed
 * submissions is exactly what the window is for, and the contract an agent reads
 * promises as much.
 *
 * Every limit applied here is read out of the same object a form's contract quotes, so
 * the numbers the agent was told are the numbers this decides by — not a second copy.
 */
export async function receiveLead(
  req: Request,
  project: IntakeProject,
  formKey: string,
  host: string,
): Promise<IntakeOutcome> {
  const limits = leadIntakeLimits();

  if (
    !(await allowLeadSubmission(
      visitorToken(req, project.slug),
      limits.visitorWindowSeconds,
      limits.maxPerVisitor,
    ))
  ) {
    return {
      kind: "refused",
      refusal: {
        code: "too_many_submissions",
        limit: limits.maxPerVisitor,
        windowSeconds: limits.visitorWindowSeconds,
      },
    };
  }

  const read = await readSubmission(req, limits);
  if (!read.ok) return { kind: "refused", refusal: read.refusal };

  // The key as declared: matched exactly (the lookup only trims surrounding space),
  // and what a stored lead names is the form's own key, never the path's spelling.
  const form = await readForm(project.id, formKey);
  if (!form) return { kind: "refused", refusal: { code: "no_such_form", form: formKey } };

  // A soft ceiling on purpose: the count and the insert are not one atomic step, so a
  // burst arriving together can carry the project a few leads past it. The window that
  // has to be exact is the visitor's one above, which is what a flood comes through.
  const since = new Date(Date.now() - limits.projectWindowSeconds * 1000);
  if ((await countLeadsSince(project.id, since)) >= limits.maxPerProject) {
    return {
      kind: "refused",
      refusal: {
        code: "project_busy",
        limit: limits.maxPerProject,
        windowSeconds: limits.projectWindowSeconds,
      },
    };
  }

  const matched = matchSubmission(form, read.body, limits, new Date());
  if (!matched.ok) return { kind: "refused", refusal: matched.refusal };

  const stored = await insertLead(project.id, form.key, matched.fields, host);
  // Queued from the core for the same reason the event below is reported from it: the
  // standard address, a connected domain and the preview all submit through here, and
  // a lead that reached one of them but nobody's inbox would be the exact failure this
  // feature exists to end. Awaited, unlike the event: the write is to our
  // own database and it is what decides whether the digest window opens at all — but
  // it can never refuse the visitor, which is enqueueLead's own promise.
  await enqueueLead(project.id, stored.id);
  // Webhooks that follow this project's leads — started, not awaited:
  // the visitor's answer does not depend on somebody's address. A submission that is
  // itself a webhook call is stored like any other but calls nobody: otherwise a
  // webhook aimed at a form would feed itself. A visitor forging the mark only keeps
  // their own lead out of webhooks; the owner still gets it by mail and in the panel.
  if (!req.headers.has(WEBHOOK_MARK)) noteLead(project.id, stored.id);
  // Reported from the core rather than from the addresses that answer a live site
  // (the standard one and a connected domain): the surface here is always the site,
  // and each entry point would be another chance to report it differently. Nothing
  // about the submission itself travels — only that one arrived, and whether it is
  // this project's first.
  //
  // Deferred, and deliberately after the lead is stored: the visitor's submission is
  // accepted at this point, so nothing this asks may turn it into an error they see.
  reportQuietly(async () => {
    const earlier = await hasEarlierLead(project.id, { at: stored.createdAt, id: stored.id });
    captureLeadReceived(project.userId, { firstLead: !earlier });
  });
  return { kind: "accepted" };
}

/**
 * Handle a submission end to end for a caller that has resolved its project — the
 * one entry point the site routes share, so neither address can answer differently.
 */
export async function handleLeadSubmission(
  req: Request,
  project: IntakeProject,
  formKey: string,
  host: string,
): Promise<NextResponse> {
  const outcome = await receiveLead(req, project, formKey, host);
  if (outcome.kind === "refused") return leadRefusalResponse(outcome.refusal);
  return NextResponse.json({ status: "accepted" }, { status: 201 });
}
