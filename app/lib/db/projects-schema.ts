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
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

// A project owned by an account, carrying two separate identities:
// the `slug` is the address — the left-most label of the served hostname, the
// machine identifier every agent operation takes, immutable once created — and
// the `name` is the free-form label the owner reads and can rename at will.
// Deletion is a soft-delete: the row stays with `deletedAt` set so the unique
// slug stays reserved (freeze) — for everyone but its owner, whose next project may
// take it back once `storageClearedAt` is set (createProject); the name is free to reuse.
export const project = pgTable(
  "project",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Unique across the whole service, including soft-deleted rows — a frozen
    // address cannot be reclaimed by anyone.
    slug: text("slug").notNull().unique(),
    // Free-form: any alphabet, spaces, capitals. Unique per owner
    // among live projects only (partial index below) — deleting a project
    // releases its name, unlike its address.
    name: text("name").notNull(),
    // One emoji shown before the name wherever the project is listed.
    // The column default is what projects created before the icon existed carry; a
    // project created today gets DEFAULT_PROJECT_ICON written explicitly on insert.
    icon: text("icon").default("🌐").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    // When deletion finished wiping the project's files; until then its address stays
    // frozen even for its owner, so the cleanup cannot delete a new site's files.
    storageClearedAt: timestamp("storage_cleared_at", { withTimezone: true }),
    // Whether the owner asked for the "made with Birta" mark to stay off this site.
    hideBadge: boolean("hide_badge").default(false).notNull(),
    // Who opens every address of the project: "invited" is the owner and the
    // project's members only; "link" is anyone holding an address of the project, with
    // the role in linkRole. One value for the project address and its own domain;
    // version and draft addresses open only for the owner and members whatever it says
    // (lib/visibility/decide.ts). The column default is what a project created today gets
    // when nothing is said; projects that predate it were backfilled to "link".
    generalAccess: text("general_access").default("invited").notNull(),
    // The role of whoever opens the project by link without being a member: only "view" or
    // "comment" — editing by link is out of scope.
    linkRole: text("link_role").default("view").notNull(),
    // The password switch inside "link". The value is kept when the
    // switch goes off, so switching it back on fills the field with the old one.
    passwordOn: boolean("password_on").default(false).notNull(),
    // The password itself, encrypted rather than hashed: the owner reads and copies it
    // in the access window. Null until one was ever saved.
    passwordCipher: text("password_cipher"),
    // Changes whenever the password is changed or switched off: a browser remembers the
    // password by this stamp, so a new one is all it takes to forget it everywhere.
    passwordStamp: text("password_stamp"),
    // Whether search engines may index the project address. Stored, not
    // effective: it only takes effect on "link" without a password.
    indexing: boolean("indexing").default(false).notNull(),
    // The version served at the project address. Moves forward on
    // publish, anywhere on rollback. `AnyPgColumn` breaks the project↔publication
    // circular type inference; `set null` keeps user-cascade deletes unblocked.
    activePublicationId: text("active_publication_id").references(
      (): AnyPgColumn => publication.id,
      { onDelete: "set null" },
    ),
    // The last version number handed out for this project. A counter rather than
    // "one past the highest row", because a number is never reused
    // and rows do go away: throwing away the newest draft, or deleting the newest
    // version out of the history, would otherwise hand the same number out twice —
    // and "do number 3" has to mean the same thing a week later.
    versionSeq: integer("version_seq").default(0).notNull(),
    // The last review-thread number handed out in this project.
    // Threads belong to the project, so their numbers are too — and, like the version
    // counter above, a number is never reused once its thread is deleted.
    reviewThreadSeq: integer("review_thread_seq").default(0).notNull(),
    // The project's tags in the order they were added: already normalised,
    // at most five. A list on the row rather than a table of its own — tags are only
    // ever read and written with their project, and their order is part of the value.
    tags: jsonb("tags").$type<string[]>().default(sql`'[]'::jsonb`).notNull(),
  },
  (table) => [
    index("project_user_id_idx").on(table.userId),
    // One name per owner, compared case-insensitively so two projects cannot
    // differ only in capitals — two labels that look identical in the list.
    // Soft-deleted rows are excluded: only the address stays frozen.
    uniqueIndex("project_user_name_idx")
      .on(table.userId, sql`lower(${table.name})`)
      .where(sql`${table.deletedAt} is null`),
    // Mirror the unions at the DB level so a stray write can't store a value the app
    // would later fail to narrow — the same guard publication.status has.
    check("project_general_access_check", sql`${table.generalAccess} in ('invited', 'link')`),
    check("project_link_role_check", sql`${table.linkRole} in ('view', 'comment')`),
  ],
);

// One row per publish attempt that reached an existing project; lets the card
// show the last outcome (success or the rejection reason).
export const publication = pgTable(
  "publication",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Monotonic insertion order — the deterministic tiebreaker for "latest"
    // when two publications share a createdAt timestamp (rapid retry/republish).
    seq: integer("seq").generatedAlwaysAsIdentity(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // When this version went live. `createdAt` is when the row was first created —
    // for a draft that is draft-creation time, long before publish — so
    // it must not be shown as the publish date. Stamped the moment a draft flips to
    // success, and at insert for the CLI publish path; stays null for a draft or a
    // rejected attempt. Surfaced as the version's date via `publishedAt ?? createdAt`.
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // A publish outcome ("success" | "rejected") or a version's lifecycle state
    // ("draft"): an editable draft version created through the online MCP surface, which
    // becomes "success" once published.
    status: text("status").notNull(),
    // Human-readable rejection reason; null on success.
    detail: text("detail"),
    // Per-project sequential version number. Set on every version row
    // (draft or published), never on a rejected attempt; never reused —
    // allocation always grows from the project's max (allocation happens
    // to draft creation, so a number exists before publish).
    version: integer("version"),
    // Agent-provided short note shown in the version history; null when omitted.
    description: text("description"),
    // Unguessable id for the public preview address and the storage prefix of
    // this version's files. Set on every version row (draft or published).
    token: text("token"),
    // The version this one was created from, for the "created from
    // version N" mark. `AnyPgColumn` breaks the self-referential type inference;
    // `set null` clears the mark on the parent's deletion — no dangling ref.
    parentId: text("parent_id").references((): AnyPgColumn => publication.id, {
      onDelete: "set null",
    }),
    // Where this version's site sits inside the package it was published from: a relative
    // directory the publisher declared ("dist"), or "" when the package is the site
    // itself. Empty means the online surfaces may edit the version; a non-empty root means
    // only the machine that holds the sources can produce the site, so those edits are
    // refused. The default is what earlier rows get — lib/db/backfill.ts then corrects the
    // ones that were published with a separate build.
    siteRoot: text("site_root").notNull().default(""),
    // Who uploaded this version. Null means the project's own owner:
    // every row that predates sharing was theirs, and a version whose author's
    // account is gone carries no signature rather than a wrong one — which is why
    // the reference nulls instead of cascading. The signature shown is resolved at
    // read time (name, or email when no name is set), like a remark's.
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    // What this version weighs: the size of the package it was published from, the
    // same number the limit on one version is checked against.
    // Null on rows published before it was recorded and on rejected attempts, so the
    // storage bar reads "not known yet" rather than "empty" for them.
    bytes: integer("bytes"),
    // When the draft's content was last changed: stamped at draft creation
    // and on every edit of it — a folder upload, a written, moved or deleted file.
    // `createdAt` alone cannot answer "last edited", which is what the panel's draft
    // row shows. Null on a published version: once live, a version never changes.
    editedAt: timestamp("edited_at", { withTimezone: true }),
    // Whether this version's content was set by uploading folders from the machine
    // that holds the sources, as opposed to being written file by file.
    // The published event is labelled with it.
    fromPackage: boolean("from_package").default(false).notNull(),
  },
  (table) => [
    index("publication_project_id_idx").on(table.projectId),
    // Mirror the status union at the DB level so a stray write can't store a
    // value the app would later fail to narrow.
    check("publication_status_check", sql`${table.status} in ('success', 'rejected', 'draft')`),
    // Turns a concurrent-allocation race into a retryable conflict; NULLs (the
    // rejected rows) stay distinct, so only real versions are constrained.
    uniqueIndex("publication_project_version_idx").on(table.projectId, table.version),
    uniqueIndex("publication_token_idx").on(table.token),
    // At most one draft per project: a concurrent second draft
    // becomes a retryable conflict instead of a silent second draft.
    uniqueIndex("publication_one_draft_idx")
      .on(table.projectId)
      .where(sql`${table.status} = 'draft'`),
  ],
);

// Access the project's owner handed to another account. One project,
// one owner, any number of members — no copy of the project and no separate cap.
//
// Revocation and a member's own exit are a TOMBSTONE (`revokedAt`), not a deleted
// row: the refusal a former member's agent must read — "you no longer have access"
// — cannot be told apart from "no such project" without one, and a stranger has to
// keep getting the non-probing answer. Granting again clears the tombstone, so the
// pair stays unique and re-granting is not a second row.
export const projectAccess = pgTable(
  "project_access",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    grantedAt: timestamp("granted_at", { withTimezone: true }).defaultNow().notNull(),
    // Set when the owner revoked it or the member left; cleared on a fresh grant.
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    // What the member may do: "edit", "comment" or "view". Members from
    // before roles existed were backfilled to "comment".
    role: text("role").default("edit").notNull(),
  },
  (table) => [
    // One row per (project, person), live or revoked: the grant path upserts on it,
    // so a duplicate grant can never become a second row.
    uniqueIndex("project_access_project_user_idx").on(table.projectId, table.userId),
    // The member's own list of sites starts here.
    index("project_access_user_idx").on(table.userId),
    check("project_access_role_check", sql`${table.role} in ('edit', 'comment', 'view')`),
  ],
);

// An invitation to an email nobody has signed up with yet. It turns into
// a project_access row the moment an account with this email is created; revoking it
// is a tombstone, so a revoked invitation gives nothing at sign-in.
export const projectInvite = pgTable(
  "project_invite",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // Lower-cased on write: emails are compared case-insensitively everywhere.
    email: text("email").notNull(),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    // One live invitation per (project, email): the second is a duplicate.
    uniqueIndex("project_invite_live_idx")
      .on(table.projectId, table.email)
      .where(sql`${table.revokedAt} is null`),
    // Redeemed by email at sign-up.
    index("project_invite_email_idx").on(table.email),
    check("project_invite_role_check", sql`${table.role} in ('edit', 'comment', 'view')`),
  ],
);

// A signed-in person asking the owner for access or for a higher role. Decided once; a
// declined request lets the next one through.
export const accessRequest = pgTable(
  "access_request",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // The role asked for; null when a stranger asked for access as such, and the
    // owner's choice is preselected by the default grant role.
    requestedRole: text("requested_role"),
    status: text("status").default("pending").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (table) => [
    // At most one undecided request per person and project: a repeat is the same one.
    uniqueIndex("access_request_pending_idx")
      .on(table.projectId, table.userId)
      .where(sql`${table.status} = 'pending'`),
    index("access_request_user_idx").on(table.userId),
    check(
      "access_request_status_check",
      sql`${table.status} in ('pending', 'granted', 'declined')`,
    ),
  ],
);

// Wrong passwords in a row from one browser on one project. The browser
// is named by a key the site host derives — its guest identity, else its address — so
// the pause holds per browser rather than per project.
export const passwordAttempt = pgTable(
  "password_attempt",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    browserKey: text("browser_key").notNull(),
    failures: integer("failures").default(0).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    // Pauses already served in a row: each next one is longer.
    pauses: integer("pauses").default(0).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.browserKey] })],
);

// The address of a version that was deleted out of the history: a
// version row is a hard delete, so this is what lets its address answer "this
// version was deleted" to someone with access instead of "nothing here".
export const deletedVersion = pgTable(
  "deleted_version",
  {
    token: text("token").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("deleted_version_project_idx").on(table.projectId)],
);

// One-shot storage maintenance that must not repeat on every boot: the row is
// written once the named task has finished, so the next start skips it. Used by
// the move of the oldest versions into the sources bucket.
export const storageBackfill = pgTable("storage_backfill", {
  name: text("name").primaryKey(),
  completedAt: timestamp("completed_at", { withTimezone: true }).defaultNow().notNull(),
});

// A project's own branded domain. At most one per project (unique
// project_id). Global exclusivity is enforced only among ACTIVE rows (partial
// unique index below): a domain may sit "pending" on several projects at once —
// pending reserves nothing — but the first project to prove control (verify)
// wins it, and no second project can then activate the same domain. This stops
// squatting: connecting a domain you do not control locks nobody out. Disconnect
// is a HARD delete (unlike a project's frozen name): the row goes away and the
// domain is free to connect again.
export const customDomain = pgTable(
  "custom_domain",
  {
    id: text("id").primaryKey(),
    // One domain per project: unique. Cascades if the project row is ever hard
    // deleted; soft-delete clears the row explicitly in the delete handler.
    projectId: text("project_id")
      .notNull()
      .unique()
      .references(() => project.id, { onDelete: "cascade" }),
    // Stored lowercased (normalizeDomain) so uniqueness is case-insensitive. Not
    // globally unique on its own — only the active partial index below is.
    domain: text("domain").notNull(),
    // "pending" (awaiting verification) | "active" (points at us, TLS on-demand).
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    // Set when the domain first passes verification and becomes active.
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (table) => [
    // Mirror the DomainStatus union at the DB level so a stray write can't store
    // a value the app would later fail to narrow.
    check("custom_domain_status_check", sql`${table.status} in ('pending', 'active')`),
    // A domain can be active on at most one project — the DB backstop for the
    // "first to verify wins" race. Pending rows are excluded, so duplicates are
    // allowed until one is promoted to active.
    uniqueIndex("custom_domain_active_domain_idx")
      .on(table.domain)
      .where(sql`${table.status} = 'active'`),
  ],
);

export const projectRelations = relations(project, ({ one, many }) => ({
  owner: one(user, {
    fields: [project.userId],
    references: [user.id],
  }),
  publications: many(publication),
  customDomain: one(customDomain),
  access: many(projectAccess),
}));

export const projectAccessRelations = relations(projectAccess, ({ one }) => ({
  project: one(project, {
    fields: [projectAccess.projectId],
    references: [project.id],
  }),
  member: one(user, {
    fields: [projectAccess.userId],
    references: [user.id],
  }),
}));

export const customDomainRelations = relations(customDomain, ({ one }) => ({
  project: one(project, {
    fields: [customDomain.projectId],
    references: [project.id],
  }),
}));

export const publicationRelations = relations(publication, ({ one }) => ({
  project: one(project, {
    fields: [publication.projectId],
    references: [project.id],
  }),
  author: one(user, {
    fields: [publication.authorId],
    references: [user.id],
  }),
}));
