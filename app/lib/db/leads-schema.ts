import { relations, sql } from "drizzle-orm";
import {
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type { LeadEntry, LeadFormField } from "@/lib/publish";

import { project } from "./projects-schema";

// A lead form declared for a project: the contract a submission is
// matched against. The agent declares it, the panel only reads it, and intake is
// derived from a row existing here — there is no separate switch.
//
// The composition is one jsonb array rather than a child table: it is always read
// and written as a whole set, and a jsonb ARRAY preserves order (unlike the keys
// of a jsonb object), which matters because the order is what the owner sees in
// the panel and what a lead card will follow.
export const leadForm = pgTable(
  "lead_form",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // The contract identifier the site's markup submits under. ASCII and
    // case-exact by validation, so matching a submission is a byte comparison.
    key: text("key").notNull(),
    // Display text for the panel only. Nullable: a form need not carry one, and
    // changing it can never change what the site has to submit.
    label: text("label"),
    fields: jsonb("fields").$type<LeadFormField[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("lead_form_project_id_idx").on(table.projectId),
    // One key per project, compared exactly: the key rule already forbids the
    // case and lookalike variations a case-insensitive index would have to absorb.
    uniqueIndex("lead_form_project_key_idx").on(table.projectId, table.key),
  ],
);

export const leadFormRelations = relations(leadForm, ({ one }) => ({
  project: one(project, {
    fields: [leadForm.projectId],
    references: [project.id],
  }),
}));

// One lead received through a declared form. A snapshot, not a view:
// what it holds is what arrived, so a later change to the form — or the form's
// deletion — never rewrites a lead the owner has already read.
export const lead = pgTable(
  "lead",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // The form's contract key, deliberately not a foreign key: deleting a form
    // must leave its leads in the panel, and a nulled reference would
    // lose the one thing that says which form they came through.
    formKey: text("form_key").notNull(),
    // The fields as declared at intake — key, type, the label of that moment and
    // the submitted value — in the order the form declared them.
    fields: jsonb("fields").$type<LeadEntry[]>().notNull(),
    // The address the submission arrived on: the standard one or a connected
    // domain. Stored rather than derived, because either can change afterwards.
    siteHost: text("site_host").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // Which lead of its calendar month this is, taken from that month's counter at
    // intake and never recomputed. The position is what a count of a
    // month's leads is measured by.
    //
    // Stamped rather than derived from the rows still present, because deleting a
    // lead must not renumber the later ones: a position derived at read time — or from
    // the highest position still stored — would change with every deletion, and the
    // order leads arrived in does not.
    //
    // The default is for a rolling release only: while one machine has migrated and
    // another still runs the previous code, that one's insert does not mention this
    // column, and a visitor's form must not fail over it.
    monthPosition: integer("month_position").default(1).notNull(),
    // When the owner opened the lead's card. Null means "new"; the transition is
    // one-way, so this column is only ever set once.
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    // The list's order and its keyset cursor: newest first, id breaking ties.
    index("lead_project_created_idx").on(table.projectId, table.createdAt.desc(), table.id.desc()),
    // The form filter and the per-form counts on the Forms tab.
    index("lead_project_form_idx").on(table.projectId, table.formKey),
    // The "new" counters — the tab badge and the dashboard's attention block —
    // which only ever ask about leads nobody has opened.
    index("lead_project_unread_idx")
      .on(table.projectId)
      .where(sql`${table.readAt} is null`),
  ],
);

// How many leads a project's calendar month has handed out positions for.
// One row per project per month, bumped at intake and never lowered.
//
// A row of its own rather than a MAX over the leads: the count is of leads that arrived,
// so it has to survive the owner deleting them. Without it deleting the newest lead
// frees its number for the next one, and clearing the month starts it over. Nothing reads a lead to know this, which also makes the panel's bar a
// single-row read.
export const leadMonth = pgTable(
  "lead_month",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // The first day of the month, cut in UTC — the one clock every deployment shares.
    month: date("month").notNull(),
    // Positions handed out. Never decremented: an intake that failed after the bump
    // costs a number, which is the safe direction to be wrong in.
    taken: integer("taken").notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.month] })],
);

export const leadRelations = relations(lead, ({ one }) => ({
  project: one(project, {
    fields: [lead.projectId],
    references: [project.id],
  }),
}));
