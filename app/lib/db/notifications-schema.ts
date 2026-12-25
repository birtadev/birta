import { relations, sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { lead } from "./leads-schema";
import { project } from "./projects-schema";
import { reviewMessage } from "./review-schema";

// What has happened to a project and has not yet left as mail.
//
// The digest window is NOT a row of its own: it is a property of this queue. A
// project's window for one kind opens at the OLDEST pending row of that kind and
// closes fifteen minutes later, so "the first lead opens the window and the ones
// that follow fold into it" is a `min(created_at)` rather than a state machine that
// several machines would have to agree about.
//
// A batch is taken with DELETE ... RETURNING, which is what makes the send happen
// exactly once across machines and frees the (project, kind) slot for the next
// window in the same statement. Nothing here records a delivery: mail is send-and-
// forget on purpose — no retries, no delivery marks — and what guarantees nothing
// is lost is the lead, the remark and the feed in the panel.
export const notificationPending = pgTable(
  "notification_pending",
  {
    id: text("id").primaryKey(),
    // Insertion order, and the only thing that can carry it: two leads accepted in the
    // same instant share a created_at, and the id is a random uuid — ordering by those
    // would shuffle a digest between readings and, worse, make "the first N of an
    // oversized window" a different N every time it is asked. Same reason
    // publication.seq and review_message.seq exist.
    seq: integer("seq").generatedAlwaysAsIdentity(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Which digest this row belongs to. Leads and remarks accumulate separately and
    // never share a window, so the kind is part of every key here. Typed, and the
    // CHECK below is what makes the type true of every row rather than only of the
    // rows this code writes.
    kind: text("kind").$type<"lead" | "remark">().notNull(),
    // The thing that happened, as exactly one of two references. Cascades on both,
    // so a lead or a remark deleted before its digest goes out simply is not in it —
    // there is nothing to report about something the owner already removed.
    leadId: text("lead_id").references(() => lead.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => reviewMessage.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // The claim reads a (project, kind) in insertion order and takes a prefix of it.
    // The other question the sweep asks — which windows are overdue — groups the whole
    // table; what that costs is stated where it is asked (lib/notifications/queue.ts).
    index("notification_pending_window_idx").on(table.projectId, table.kind, table.seq),
    // Three things, and each of them is something the digest reads by.
    //
    // A KIND the code knows: a row of any other kind is never claimed and never
    // deleted, so its window stays overdue for ever — and fifty of them would fill
    // every slot of every pass and stop notifications altogether.
    //
    // Exactly one subject, never both and never neither — the same shape review_message
    // uses for its two kinds of author.
    //
    // And the subject that MATCHES the kind: a row calling itself a lead while carrying
    // a message id would be claimed, found to describe nothing, and destroyed without a
    // word.
    check(
      "notification_pending_subject_check",
      sql`${table.kind} in ('lead', 'remark')
        and (${table.leadId} is null) <> (${table.messageId} is null)
        and (${table.kind} = 'lead') = (${table.leadId} is not null)`,
    ),
  ],
);

export const notificationPendingRelations = relations(notificationPending, ({ one }) => ({
  project: one(project, {
    fields: [notificationPending.projectId],
    references: [project.id],
  }),
  lead: one(lead, {
    fields: [notificationPending.leadId],
    references: [lead.id],
  }),
  message: one(reviewMessage, {
    fields: [notificationPending.messageId],
    references: [reviewMessage.id],
  }),
}));
