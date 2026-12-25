import { boolean, index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

// A person's own webhooks: an address Birta calls when that person writes in
// a thread — every message, or only one that mentions their connected agent — or when a
// form in a project they may edit takes a lead. Account-level: it covers every project
// the person owns or is a member of, and what it may send is decided when the event
// happens, from the rights the person holds then.
export const accountWebhook = pgTable(
  "account_webhook",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    // Sealed (lib/sealed.ts); null when the receiver takes calls without a key.
    key: text("key"),
    enabled: boolean("enabled").default(true).notNull(),
    // "My message in a thread".
    onMessage: boolean("on_message").default(true).notNull(),
    // "mention" — only a message that mentions the person's own agent; "all" — every
    // message the person writes.
    messageMode: text("message_mode").default("mention").notNull(),
    // Within "mention": "any" of the person's agents, or only the "selected" handles.
    agentScope: text("agent_scope").default("any").notNull(),
    handles: jsonb("handles").$type<string[]>().default([]).notNull(),
    // "New lead".
    onLead: boolean("on_lead").default(false).notNull(),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    // The category of the last failed delivery; null once a delivery was accepted.
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("account_webhook_user_idx").on(table.userId)],
);
