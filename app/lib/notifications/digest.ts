// Turning one claimed window into mail.
//
// The two digests differ in exactly one way, and it is worth stating before the code:
// a leads digest is the same message for everyone with access, because a visitor's
// submission is news to all of them; a remarks digest is per person, because nobody
// is told what they themselves just wrote, and someone who was the only author that
// window hears nothing at all.
//
// A message that cannot be delivered costs nothing but itself — see ./deliver.ts.

import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { renderLeadsDigest, type DigestLead } from "@/lib/email/leads-digest";
import { renderRemarksDigest, type DigestVersion } from "@/lib/email/remarks-digest";
import type { EmailContent } from "@/lib/email/types";
import type { Project } from "@/lib/projects/repo";
import { canComment, canEditContent } from "@/lib/projects/roles";

import type { Deliverer } from "./deliver";
import { leadUrl, projectReviewTarget } from "./links";
import { projectRecipients } from "./recipients";
import { leadSubjects, remarkSubjects, type RemarkSubject } from "./subjects";

/**
 * What a pass carries into every message it sends: the edition's brand, and the way
 * to deliver. Both are built BEFORE any batch is claimed, so a stack that could never
 * have rendered or addressed a message fails with its queue intact (see ./sweep.ts).
 */
export interface DigestPass {
  productName: string;
  deliver: Deliverer;
}

/**
 * The leads that came in while the window was open, mailed to everyone who may read them.
 * One rendering per language rather than per person: the message is the same for all of
 * them, and a project shared across two languages is the only case that costs a second
 * render.
 */
export async function sendLeadsDigest(
  target: Project,
  leadIds: string[],
  pass: DigestPass,
): Promise<boolean> {
  const [leads, recipients] = await Promise.all([
    leadSubjects(target.id, leadIds),
    // Leads are read by those who edit the site.
    projectRecipients(target, canEditContent),
  ]);
  // Every lead of the window was deleted before it closed, or there is nobody left to
  // tell — either way nothing went out, and the caller has to be able to say so.
  if (leads.length === 0 || recipients.length === 0) return false;

  const rows = leads.map(
    (subject): DigestLead => ({
      formName: subject.formName,
      at: subject.at,
      fields: subject.fields,
      url: leadUrl(target.slug, subject.id),
    }),
  );

  // One rendering per language — and the catalog is only loaded on a miss, which is
  // the same thing said once rather than as two caches keyed alike.
  const byLocale = new Map<string, EmailContent>();
  let sent = false;
  for (const recipient of recipients) {
    let content = byLocale.get(recipient.locale);
    if (content === undefined) {
      content = renderLeadsDigest({
        productName: pass.productName,
        projectName: target.name,
        leads: rows,
        i18n: getI18nInstance(recipient.locale),
      });
      byLocale.set(recipient.locale, content);
    }
    if (await pass.deliver(recipient, content, { kind: "lead", project: target.slug })) {
      sent = true;
    }
  }
  return sent;
}

/** The remarks of one window grouped by the version they were left on, lowest version first. */
function byVersion(remarks: RemarkSubject[]): DigestVersion[] {
  const groups = new Map<number, DigestVersion>();
  for (const remark of remarks) {
    let group = groups.get(remark.version);
    if (group === undefined) {
      group = { version: remark.version, remarks: [] };
      groups.set(remark.version, group);
    }
    group.remarks.push({
      author: remark.author,
      agent: remark.agent,
      body: remark.body,
      change: remark.change,
      at: remark.at,
    });
  }
  // Ordered by the number, not by which version happened to be written on first: the
  // reader knows their versions by number, and a list that reshuffles itself per
  // window is one they have to read from the top every time.
  return [...groups.values()].sort((a, b) => a.version - b.version);
}

/**
 * What was said on the project's versions while the window was open.
 *
 * Rendered per person, not per language: what each of them is shown depends on what
 * they themselves wrote. A guest's remark is in everyone's copy — a guest
 * has no account here and receives nothing.
 */
export async function sendRemarksDigest(
  target: Project,
  messageIds: string[],
  pass: DigestPass,
): Promise<boolean> {
  const [remarks, recipients, reviewUrl] = await Promise.all([
    remarkSubjects(target.id, messageIds),
    // Remarks are read by those who see threads; the view role does not.
    projectRecipients(target, canComment),
    projectReviewTarget(target),
  ]);
  if (remarks.length === 0 || recipients.length === 0) return false;
  // The link opens the project address, else the draft; with neither the message goes
  // without it.

  // Two things decide what a person is shown: their language, and which remarks are
  // left after their own are taken out. Everyone who wrote nothing this window sees
  // the same message, which on a shared project is most of the recipients — so the
  // cache is keyed on both rather than rendering per person.
  const byShape = new Map<string, EmailContent>();
  let sent = false;
  for (const recipient of recipients) {
    const theirs = remarks.filter((remark) => remark.authorId !== recipient.userId);
    // They wrote everything in this window: there is nothing to tell them about.
    if (theirs.length === 0) continue;
    const key = `${recipient.locale}\n${theirs.map((remark) => remark.id).join(",")}`;
    let content = byShape.get(key);
    if (content === undefined) {
      content = renderRemarksDigest({
        productName: pass.productName,
        projectName: target.name,
        versions: byVersion(theirs),
        reviewUrl,
        i18n: getI18nInstance(recipient.locale),
      });
      byShape.set(key, content);
    }
    if (await pass.deliver(recipient, content, { kind: "remark", project: target.slug })) {
      sent = true;
    }
  }
  return sent;
}
