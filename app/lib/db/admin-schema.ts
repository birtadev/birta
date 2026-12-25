import { boolean, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";
import { project } from "./projects-schema";

/**
 * A ban on an account. The row IS the ban: lifting it deletes the row,
 * so "ban once, email once" is an insert that does nothing on conflict, and the later of
 * two opposite actions wins without any version column.
 */
export const accountBan = pgTable("account_ban", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  bannedAt: timestamp("banned_at", { withTimezone: true }).notNull().defaultNow(),
  // The admin is named by email, not by id: the record shows who banned even after
  // that admin's account is gone.
  bannedByEmail: text("banned_by_email").notNull(),
  // The email about this ban did not go out; shown while this ban lasts, never resent.
  emailFailed: boolean("email_failed").notNull().default(false),
});

/** A project's own block, independent of its owner's ban; same shape as a ban. */
export const projectBlock = pgTable("project_block", {
  projectId: text("project_id")
    .primaryKey()
    .references(() => project.id, { onDelete: "cascade" }),
  blockedAt: timestamp("blocked_at", { withTimezone: true }).notNull().defaultNow(),
  blockedByEmail: text("blocked_by_email").notNull(),
  emailFailed: boolean("email_failed").notNull().default(false),
});

/**
 * Who issued the account's current password and when. The password
 * itself is the credential row in `account`; a credential without this row was issued
 * before the admin section existed.
 */
export const issuedPassword = pgTable("issued_password", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  issuedByEmail: text("issued_by_email").notNull(),
});

/**
 * The live invite link of an account: one per account, so issuing a new one
 * replaces the row and the previous link stops working. Only the SHA-256 of the token is
 * kept — the link itself is shown to the admin once and mailed, never stored. Using the
 * link deletes the row.
 */
export const inviteLink = pgTable("invite_link", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  issuedByEmail: text("issued_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * An account that came in through an invite link on a stack without mail and has not
 * set its password yet: every panel page sends it to the set-password
 * screen until the row is gone.
 */
export const passwordSetup = pgTable("password_setup", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** When a person's online agent connection last called; coarse, once a minute. */
export const agentConnectionUse = pgTable(
  "agent_connection_use",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId] })],
);
