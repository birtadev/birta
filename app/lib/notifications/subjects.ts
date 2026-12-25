// What a claimed batch actually says: the leads and the remarks behind the
// ids the queue handed back.
//
// Read here rather than in the leads and review repos because the shape wanted is the
// digest's own — a lead with the title of the form it came through, a remark with the
// version it sits on and the person who signed it — and because a batch is read once,
// by one caller, on a background pass.
//
// Everything is scoped by project id in the WHERE, not filtered afterwards: the queue
// rows are trusted, but "this batch belongs to this project" is the property the whole
// send rests on, and it costs nothing to state it in the query.

import { and, eq, inArray } from "drizzle-orm";

import type { LeadEntry } from "@/lib/publish";

import { getDb } from "@/lib/db";
import {
  lead,
  leadForm,
  reviewMessage,
  reviewThread,
  user,
} from "@/lib/db/schema";
import { accountSignature } from "@/lib/projects/authors";
import type { ElementChange } from "@/lib/review/change";

/**
 * Put rows back into the order their ids were asked for.
 *
 * The queue carries arrival order in its own sequence, and the claim hands the ids
 * over in it; a query's ORDER BY would throw that away and re-derive an order from
 * columns that cannot express it — two leads accepted in one instant share a
 * created_at, and their ids are random.
 */
function inAskedOrder<T extends { id: string }>(rows: T[], ids: string[]): T[] {
  const position = new Map(ids.map((id, index) => [id, index]));
  // A row nobody asked for can only come from a defect in the scoping above, and it
  // goes LAST rather than first: whatever it is, it must not be the line at the top of
  // somebody's message.
  const at = (row: T): number => position.get(row.id) ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((a, b) => at(a) - at(b));
}

/** One lead of a batch, titled by the form as it stands now. */
export interface LeadSubject {
  id: string;
  // The form's title, or the key it was declared under when it carries none — the
  // same fallback the panel's list and a lead's card use.
  formName: string;
  at: Date;
  fields: LeadEntry[];
  // Which lead of its calendar month this is.
  monthPosition: number;
}

/** One remark of a batch, with the version it was written on. */
export interface RemarkSubject {
  id: string;
  // The number of the version it was left on, which titles its group — the version
  // itself may be gone since.
  version: number;
  // Who signed it, and — when that is an account — which one, so a recipient never
  // reads their own words back. Null for an agent's message: those are
  // not its person's own words, and they are in that person's copy too.
  author: string;
  authorId: string | null;
  // Set for an agent's message: the tool it connected through.
  agent: { name: string | null } | null;
  body: string;
  // The element change a remark carries; it stands in for a body left empty.
  change: ElementChange | null;
  at: Date;
}

/**
 * The leads of a batch, oldest first. A lead deleted between arriving and the window
 * closing is simply absent — the queue row went with it, and there is nothing to say
 * about something the owner has already removed.
 */
export async function leadSubjects(projectId: string, ids: string[]): Promise<LeadSubject[]> {
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select({
      id: lead.id,
      formKey: lead.formKey,
      formLabel: leadForm.label,
      fields: lead.fields,
      at: lead.createdAt,
      monthPosition: lead.monthPosition,
    })
    .from(lead)
    // The form's title as it stands now, or null when it carries none or is gone —
    // the same join the feed makes, and the same fallback the panel's list applies.
    .leftJoin(
      leadForm,
      and(eq(leadForm.projectId, lead.projectId), eq(leadForm.key, lead.formKey)),
    )
    .where(and(eq(lead.projectId, projectId), inArray(lead.id, ids)));
  return inAskedOrder(rows, ids).map((row) => ({
    id: row.id,
    formName: row.formLabel ?? row.formKey,
    at: row.at,
    fields: row.fields,
    monthPosition: row.monthPosition,
  }));
}

/**
 * How a message is signed in the mail: exactly as it is signed on the version — an
 * account's name (its email when it set none), the nickname issued to whoever opened
 * the version by link, or the person an agent wrote for. Kept
 * identical on purpose: a person reading the digest has to be able to recognise the
 * message when they open the page.
 */
function signatureOf(row: {
  authorKind: string;
  signature: string | null;
  name: string | null;
  email: string | null;
}): string {
  if (row.authorKind !== "account") return row.signature ?? "";
  if (row.email !== null) return accountSignature(row.name, row.email);
  // The reference cascades, so a message outliving its author is not a state the
  // product can reach; an empty signature is the honest answer if it ever did.
  return "";
}

/**
 * The remarks of a batch, oldest first, each with the number of the version it was
 * left on. The thread is the project's, so the message belongs to it whether or not
 * that version still exists.
 */
export async function remarkSubjects(
  projectId: string,
  ids: string[],
): Promise<RemarkSubject[]> {
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select({
      id: reviewMessage.id,
      body: reviewMessage.body,
      change: reviewMessage.change,
      at: reviewMessage.createdAt,
      authorId: reviewMessage.authorId,
      authorKind: reviewMessage.authorKind,
      signature: reviewMessage.signature,
      agentName: reviewMessage.agentName,
      name: user.name,
      email: user.email,
      version: reviewMessage.leftOnVersion,
    })
    .from(reviewMessage)
    .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
    .leftJoin(user, eq(reviewMessage.authorId, user.id))
    .where(and(eq(reviewThread.projectId, projectId), inArray(reviewMessage.id, ids)));
  return inAskedOrder(rows, ids).map((row) => ({
    id: row.id,
    version: row.version,
    author: signatureOf(row),
    authorId: row.authorKind === "agent" ? null : row.authorId,
    agent: row.authorKind === "agent" ? { name: row.agentName } : null,
    body: row.body,
    change: row.change ?? null,
    at: row.at,
  }));
}
