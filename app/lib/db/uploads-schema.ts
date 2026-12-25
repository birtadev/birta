import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";
import { project } from "./projects-schema";

/** The answer a send got, kept so a repeat on the used address can replay it. */
export interface StoredUploadAnswer {
  status: number;
  body: Record<string, unknown>;
}

/**
 * An upload address of a draft: issued to an agent on the online connection,
 * it takes one send of files into that draft for a short while. The address itself is
 * never stored — only the hash of its unguessable part — so neither this table nor a log
 * line can hand it back.
 *
 * `state` is the address's life: open (takes a send), busy (one send is being received)
 * and used (one send was read and answered). Expiry is not a state: it is `expiresAt`
 * against the clock, so a used or open address simply stops being reachable.
 */
export const draftUpload = pgTable(
  "draft_upload",
  {
    id: text("id").primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    // The draft row, deliberately without a reference: a draft published or discarded
    // after the address was issued must still be answered as such, not as an
    // address that never existed, so the address outlives its row.
    publicationId: text("publication_id").notNull(),
    // The draft's number, for the refusal that names it once the row is gone.
    version: integer("version").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // The project's address as the issuing call named it: a send is checked again the
    // way a per-file edit by that address would be, and a deleted project's
    // address stops resolving exactly as it does for the edit.
    projectSlug: text("project_slug").notNull(),
    // The person whose connection asked for the address: the send acts as them.
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // The OAuth client that asked, for the send's call event.
    clientId: text("client_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    state: text("state").notNull().default("open"),
    busySince: timestamp("busy_since", { withTimezone: true }),
    usedAt: timestamp("used_at", { withTimezone: true }),
    result: jsonb("result").$type<StoredUploadAnswer>(),
  },
  (table) => [
    index("draft_upload_publication_idx").on(table.publicationId),
    check("draft_upload_state_check", sql`${table.state} in ('open', 'busy', 'used')`),
  ],
);

/**
 * A short lease on one draft's files. A send puts its files in while
 * holding it, and publishing or discarding the draft takes it too, so each sees the
 * draft either wholly before or wholly after a send. A lease, not a database lock: the
 * work under it is storage traffic that must not pin a connection, and a holder that
 * died leaves a row that goes stale and is taken over instead of locking the draft.
 */
export const draftLock = pgTable("draft_lock", {
  publicationId: text("publication_id").primaryKey(),
  holder: text("holder").notNull(),
  since: timestamp("since", { withTimezone: true }).defaultNow().notNull(),
});
