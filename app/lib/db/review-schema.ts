import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

import type { ElementChange } from "@/lib/review/change";

import { user } from "./auth-schema";
import { project, publication } from "./projects-schema";

// A review thread of a project.
//
// It belongs to the PROJECT, not to a version: one number, one state and one
// conversation on every version, the way a comment belongs to a shared document
// rather than to one revision of it. Publishing, rolling back, throwing a draft away
// or deleting a version never touch it; deleting the project does (its row goes, and
// the cascade takes the rest).
//
// Where its pin sits is per version — see reviewPlacement below. What the thread
// itself remembers is the element it is looking for: the one its pin last stood on
// while the version holding it was actual (the draft, or the version on the project
// address), or the one it was left on. That is what a search starts from when an edit
// cannot carry the pin along.
//
// Deletion is a real delete: the number is never handed out again because it comes
// from the project's counter, not from what rows exist.
export const reviewThread = pgTable(
  "review_thread",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Display number, allocated from project.review_thread_seq so it only ever grows.
    number: integer("number").notNull(),
    // The element the thread is looking for (see above): its page — pathname +
    // search, as the browser saw it — the selector it was found by there, and its
    // label, which also titles the thread.
    soughtPage: text("sought_page").notNull(),
    soughtSelector: text("sought_selector").notNull(),
    soughtLabel: text("sought_label").notNull(),
    // Left on a markdown document page: the document's path inside the
    // site of the version it was left on, and the block's text as written in the
    // source at the moment the thread was opened. Both null for any other page.
    docPath: text("doc_path"),
    docBlock: text("doc_block"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // Turns a concurrent allocation race into a conflict rather than two threads
    // under one number.
    uniqueIndex("review_thread_project_number_idx").on(table.projectId, table.number),
    // The bubble's count and the version-history header only ever ask about threads
    // nobody has closed.
    index("review_thread_open_idx").on(table.projectId).where(sql`${table.resolvedAt} is null`),
    // Not for reading — for the write Postgres makes on the other side of the
    // reference when an account is deleted.
    index("review_thread_resolved_by_idx").on(table.resolvedBy),
  ],
);

// Where a thread's pin sits on one version. No row means the place on
// that version is not known yet — the version appeared after the thread did and has
// not been searched, or the last attempt failed — and the thread reads as unplaced
// there until it is. `placed = false` is the settled answer "the element is not on
// this version".
//
// On a published version the row, once written, never changes: its files never do.
// On the draft it is carried along by every edit (lib/review/anchor.ts). Deleting the
// version takes its rows; the thread stays.
export const reviewPlacement = pgTable(
  "review_placement",
  {
    threadId: text("thread_id")
      .notNull()
      .references(() => reviewThread.id, { onDelete: "cascade" }),
    publicationId: text("publication_id")
      .notNull()
      .references(() => publication.id, { onDelete: "cascade" }),
    placed: boolean("placed").notNull(),
    page: text("page"),
    selector: text("selector"),
    label: text("label"),
  },
  (table) => [
    primaryKey({ columns: [table.threadId, table.publicationId] }),
    // Every read of a version's state asks for all of its placements at once.
    index("review_placement_publication_idx").on(table.publicationId),
    // A pin always knows where it points; "not here" carries nothing.
    check(
      "review_placement_check",
      sql`not ${table.placed} or (${table.page} is not null and ${table.selector} is not null and ${table.label} is not null)`,
    ),
  ],
);

// One person reviewing a project without an account. Exists only for
// a project open to anyone holding the link with the role "comment".
//
// The row IS the nickname: it is issued by us, never chosen, and it is what the
// owner reads beside a remark. Which is why it is a row and not a value carried in
// the browser's cookie alone — two guests of one project must not end up under the
// same name, and only a unique index can promise that under concurrency.
//
// The id comes from the signed cookie on the project's host, so it is scoped to one
// project by construction: the same person on another project is a different guest.
// Guests of the version addresses that existed before guests were tied to a project were
// dropped with those addresses; their messages keep the signature they were left under.
export const reviewGuest = pgTable(
  "review_guest",
  {
    // The id minted into the guest's cookie; the cookie's signature is what makes it
    // unforgeable, and it is what lets a guest edit their own messages on return.
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Two words, issued in the language the guest's browser asked for at the moment
    // it was allocated. Stored as the text it will always be read as, which is the
    // whole of "never translated afterwards": there is no
    // language recorded beside it, because nothing may act on one.
    nickname: text("nickname").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // "Differs from every other author's nickname", enforced rather than hoped for within
    // one project: the allocator retries on this conflict with a fresh pick, and
    // steers clear of names already signed on the project's threads.
    uniqueIndex("review_guest_project_nickname_idx").on(
      table.projectId,
      sql`lower(${table.nickname})`,
    ),
  ],
);

// One message in a thread. The first one is the remark itself: deleting it takes
// the whole thread with it, which is why order matters and is
// indexed rather than inferred.
export const reviewMessage = pgTable(
  "review_message",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => reviewThread.id, { onDelete: "cascade" }),
    // Insertion order, and the only thing that can carry it: two messages written
    // in the same instant share a createdAt, and the id is a random uuid — ordering
    // by those would let a reply overtake the remark it answers. Same reason
    // publication.seq exists.
    seq: integer("seq").generatedAlwaysAsIdentity(),
    // Who wrote it. The signature shown is this account's name, or its email when
    // no name is set — resolved at read time, so renaming an account re-signs
    // everything it wrote rather than leaving a stale copy.
    //
    // The author is not always the account the project hangs off: sharing lets a
    // member write, and a link lets an account with no access to the project write
    // on a version opened by link. The cascade stays because nothing in the product
    // deletes an account — the only way to reach it is by hand in the database.
    // Whenever account deletion does arrive, this has to become a nulled reference
    // with a "deleted account" signature, and the message delete rule has to let
    // someone clean up after it: as it stands, a member's deletion would take their
    // messages and leave the thread standing with its remark gone — a pin nobody can
    // remove.
    //
    // Null exactly when the author is a guest — see the check below.
    authorId: text("author_id").references(() => user.id, { onDelete: "cascade" }),
    // The other kind of author: someone who opened the version by link, with no
    // account. The signature shown is that guest's issued nickname, and
    // it is NOT resolved back to an account if they later sign in — a message keeps
    // the name it was signed with.
    //
    // Nulled rather than cascaded: the guests of the old version addresses
    // were dropped while their messages stay. The signature below is what the message
    // is read by.
    guestId: text("guest_id").references(() => reviewGuest.id, { onDelete: "set null" }),
    // Which of the three authors this is: an account, a guest, or an agent
    // writing on behalf of the account in authorId.
    authorKind: text("author_kind").default("account").notNull(),
    // The signature fixed at the moment of writing, for the two authors whose name
    // must not change afterwards: a guest's issued nickname, and — for an agent — the
    // signature of the person the connection acts for. Null for an account, whose
    // signature is resolved on every read.
    signature: text("signature"),
    // The tool the agent connected through, as it named itself; null when it gave no
    // name, and the reader's language supplies the word instead.
    agentName: text("agent_name"),
    // The number of the version the message was left on; a
    // number rather than a reference, because that version may be deleted while the
    // message stays.
    leftOnVersion: integer("left_on_version").notNull(),
    body: text("body").notNull(),
    // What the remark asks the element to become: its new text and the new
    // values of the style properties the reviewer changed — only what to change, never
    // how it looked. Only a thread's first message carries one; null everywhere else,
    // and on every remark left before the feature. The body may be empty when this is
    // set: the change is then the whole remark.
    change: jsonb("change").$type<ElementChange>(),
    // The version an agent's answer offers to open: the draft it made
    // the edit in. Nulled when that version goes, and the action goes with it.
    actionPublicationId: text("action_publication_id").references(() => publication.id, {
      onDelete: "set null",
    }),
    // What only the author of this message reads under it: the reason
    // the agent they called could not answer in the thread. Null almost always.
    notice: text("notice"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // Set when the author rewrites their own message; null means untouched.
    editedAt: timestamp("edited_at", { withTimezone: true }),
  },
  (table) => [
    // The thread's reading order.
    index("review_message_thread_seq_idx").on(table.threadId, table.seq),
    // Same reason as the thread's resolver index: this table is unbounded across the
    // whole system, and the cascade behind a deleted account has to find its rows.
    index("review_message_author_idx").on(table.authorId),
    // And the same for a deleted version taking its guests with it.
    index("review_message_guest_idx").on(table.guestId),
    // Exactly one kind of author, with what that kind needs: an account its id; a
    // guest its fixed nickname (the guest row itself may be gone — see guestId); an
    // agent the account it acts for and the signature fixed when it wrote. "Only the
    // author may edit or delete" is decided by comparing these to the viewer, and a
    // row with two authors or none would have no answer.
    check(
      "review_message_author_check",
      sql`(${table.authorKind} = 'account' and ${table.authorId} is not null and ${table.guestId} is null)
        or (${table.authorKind} = 'guest' and ${table.authorId} is null and ${table.signature} is not null)
        or (${table.authorKind} = 'agent' and ${table.authorId} is not null and ${table.guestId} is null and ${table.signature} is not null)`,
    ),
  ],
);

// A grant the panel minted and a version host has already spent.
//
// Two jobs. The single-use rule cannot live in process memory: machines start on
// demand, so a grant redeemed on one could be replayed against another inside its
// short life, and one row per nonce is what makes "once" mean once installation-wide.
//
// And it is what ends a handshake that cannot finish. A browser that will not keep the
// version host's cookie would otherwise bounce between the panel and the version for
// ever, since every visit looks like a first one. The spend is recorded against the
// session and the version, so the panel can see it has already handed this browser a
// grant for this version moments ago, and stop instead of minting another.
//
// Rows are swept as they expire — the table only ever holds the last few seconds.
export const reviewGrantUse = pgTable(
  "review_grant_use",
  {
    // The grant's own nonce; the primary key IS the single-use guarantee.
    nonce: text("nonce").primaryKey(),
    // Who it was minted for, and for which address — the pair the retry check asks
    // about. The address is a scope (lib/review/access.ts): a version's token, or a
    // project's id; the column keeps the name it had when only versions had one.
    sessionId: text("session_id").notNull(),
    versionToken: text("version_token").notNull(),
    spentAt: timestamp("spent_at", { withTimezone: true }).defaultNow().notNull(),
    // When the grant stops being accepted anyway, so the row can go.
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    // The sweep runs on the redemption path, with the owner waiting on the redirect,
    // so it must not be a scan of the table.
    index("review_grant_use_expires_idx").on(table.expiresAt),
    // "Has this browser already been given one of these?" — asked once per handshake.
    index("review_grant_use_session_idx").on(table.sessionId, table.versionToken, table.spentAt),
  ],
);

// A person's own connected agent called into a thread by "@<short name>".
// One row per agent name a new message mentions; nothing about delivery lives here —
// the agent either got the event at once or reads its mentions in still-open threads.
export const reviewAgentMention = pgTable(
  "review_agent_mention",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => reviewThread.id, { onDelete: "cascade" }),
    messageId: text("message_id")
      .notNull()
      .references(() => reviewMessage.id, { onDelete: "cascade" }),
    // Who mentioned: only that person's agent with this short name is called.
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("review_agent_mention_user_handle_idx").on(table.userId, table.handle, table.createdAt),
    uniqueIndex("review_agent_mention_message_handle_idx").on(table.messageId, table.handle),
  ],
);

export const reviewThreadRelations = relations(reviewThread, ({ one, many }) => ({
  project: one(project, {
    fields: [reviewThread.projectId],
    references: [project.id],
  }),
  messages: many(reviewMessage),
  placements: many(reviewPlacement),
}));

export const reviewPlacementRelations = relations(reviewPlacement, ({ one }) => ({
  thread: one(reviewThread, {
    fields: [reviewPlacement.threadId],
    references: [reviewThread.id],
  }),
  version: one(publication, {
    fields: [reviewPlacement.publicationId],
    references: [publication.id],
  }),
}));

export const reviewMessageRelations = relations(reviewMessage, ({ one }) => ({
  thread: one(reviewThread, {
    fields: [reviewMessage.threadId],
    references: [reviewThread.id],
  }),
  author: one(user, {
    fields: [reviewMessage.authorId],
    references: [user.id],
  }),
  guest: one(reviewGuest, {
    fields: [reviewMessage.guestId],
    references: [reviewGuest.id],
  }),
}));

export const reviewGuestRelations = relations(reviewGuest, ({ one, many }) => ({
  project: one(project, {
    fields: [reviewGuest.projectId],
    references: [project.id],
  }),
  messages: many(reviewMessage),
}));
