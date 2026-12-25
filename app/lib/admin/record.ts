// One person's record: who they are, where their ban and password
// stand, the projects they own and the agents they connected — read-only lists.

import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { BUILT_IN_CLIENT_ID } from "@/extensions/built-in-agent";
import { getDb } from "@/lib/db";
import {
  accountBan,
  agentConnectionUse,
  customDomain,
  issuedPassword,
  oauthRefreshToken,
  oauthClient,
  project,
  projectBlock,
  publication,
  user,
} from "@/lib/db/schema";

import { hasPassword } from "./password";

/** The ban as the record shows it. */
export interface RecordBan {
  bannedAt: Date;
  bannedByEmail: string;
  emailFailed: boolean;
}

/** The issued password: none, issued here (who and when), or issued before the feature. */
export type RecordPassword =
  | { kind: "none" }
  | { kind: "issued"; issuedAt: Date; issuedByEmail: string }
  | { kind: "issued_earlier" };

/** One project the person owns. */
export interface RecordProject {
  id: string;
  name: string;
  slug: string;
  domain: string | null;
  versions: number;
  lastPublishedAt: Date | null;
  // The project's own block only, not the owner's ban.
  block: { blockedAt: Date; blockedByEmail: string; emailFailed: boolean } | null;
}

/** One live connection of the person's own agent. */
export interface RecordAgent {
  key: string;
  name: string;
  connectedAt: Date;
  lastUsedAt: Date | null;
}

/** Everything the record shows. */
export interface PersonRecord {
  id: string;
  email: string;
  admin: boolean;
  createdAt: Date;
  ban: RecordBan | null;
  password: RecordPassword;
  projects: RecordProject[];
  agents: RecordAgent[];
}

/** The record, or null when there is no such account (any more). */
export async function readRecord(userId: string, now: Date = new Date()): Promise<PersonRecord | null> {
  const db = getDb();
  const [person] = await db
    .select({ user, ban: accountBan, issued: issuedPassword })
    .from(user)
    .leftJoin(accountBan, eq(accountBan.userId, user.id))
    .leftJoin(issuedPassword, eq(issuedPassword.userId, user.id))
    .where(eq(user.id, userId))
    .limit(1);
  if (person === undefined) return null;

  const [password, projects, agents] = await Promise.all([
    passwordState(userId, person.issued),
    ownedProjects(userId),
    liveAgents(userId, now),
  ]);
  return {
    id: person.user.id,
    email: person.user.email,
    admin: person.user.isAdmin,
    createdAt: person.user.createdAt,
    ban:
      person.ban === null
        ? null
        : {
            bannedAt: person.ban.bannedAt,
            bannedByEmail: person.ban.bannedByEmail,
            emailFailed: person.ban.emailFailed,
          },
    password,
    projects,
    agents,
  };
}

/** Where the password stands; a credential with no issued row predates the feature. */
async function passwordState(
  userId: string,
  issued: { issuedAt: Date; issuedByEmail: string } | null,
): Promise<RecordPassword> {
  if (!(await hasPassword(getDb(), userId))) return { kind: "none" };
  return issued === null
    ? { kind: "issued_earlier" }
    : { kind: "issued", issuedAt: issued.issuedAt, issuedByEmail: issued.issuedByEmail };
}

/** The live projects the person owns, newest first, with version counts and own blocks. */
async function ownedProjects(userId: string): Promise<RecordProject[]> {
  const db = getDb();
  const rows = await db
    .select({ project, domain: customDomain.domain, block: projectBlock })
    .from(project)
    .leftJoin(customDomain, eq(customDomain.projectId, project.id))
    .leftJoin(projectBlock, eq(projectBlock.projectId, project.id))
    .where(and(eq(project.userId, userId), isNull(project.deletedAt)))
    .orderBy(desc(project.createdAt));
  if (rows.length === 0) return [];
  // Versions are numbered rows (drafts and publications); rejected attempts carry none.
  const stats = await db
    .select({
      projectId: publication.projectId,
      versions: sql<number>`count(${publication.version})::int`,
      lastPublishedAt: sql<Date | null>`max(${publication.publishedAt})`,
    })
    .from(publication)
    .where(inArray(publication.projectId, rows.map((r) => r.project.id)))
    .groupBy(publication.projectId);
  const byProject = new Map(stats.map((s) => [s.projectId, s]));
  return rows.map((r) => {
    const s = byProject.get(r.project.id);
    const last = s?.lastPublishedAt ?? null;
    return {
      id: r.project.id,
      name: r.project.name,
      slug: r.project.slug,
      domain: r.domain,
      versions: Number(s?.versions ?? 0),
      // A raw aggregate comes back as text from some drivers; read it as a date either way.
      lastPublishedAt: last === null ? null : new Date(last),
      block:
        r.block === null
          ? null
          : { blockedAt: r.block.blockedAt, blockedByEmail: r.block.blockedByEmail, emailFailed: r.block.emailFailed },
    };
  });
}

/**
 * The person's live connections: chat grants whose refresh token still works (as
 * hasChatConnection counts them). The built-in agent is not one of them.
 */
async function liveAgents(userId: string, now: Date): Promise<RecordAgent[]> {
  const grants = await getDb()
      .select({
        clientId: oauthRefreshToken.clientId,
        name: oauthClient.name,
        connectedAt: sql<Date>`min(${oauthRefreshToken.createdAt})`,
        lastUsedAt: agentConnectionUse.lastUsedAt,
      })
      .from(oauthRefreshToken)
      .innerJoin(oauthClient, eq(oauthClient.clientId, oauthRefreshToken.clientId))
      .leftJoin(
        agentConnectionUse,
        and(eq(agentConnectionUse.userId, userId), eq(agentConnectionUse.clientId, oauthRefreshToken.clientId)),
      )
      .where(and(eq(oauthRefreshToken.userId, userId), ne(oauthRefreshToken.clientId, BUILT_IN_CLIENT_ID)))
      .groupBy(oauthRefreshToken.clientId, oauthClient.name, agentConnectionUse.lastUsedAt)
      // Every refresh revokes the old row, so the first row of the chain dates the
      // connection while a live one says it still works. A raw Date in sql`` is not
      // serialized by the postgres driver (pglite forgives it), hence the ISO cast.
      .having(
        sql`bool_or(${oauthRefreshToken.revoked} is null and ${oauthRefreshToken.expiresAt} > ${now.toISOString()}::timestamptz)`,
      );
  const online: RecordAgent[] = grants.map((g) => ({
    key: `online:${g.clientId}`,
    name: g.name ?? g.clientId,
    connectedAt: new Date(g.connectedAt),
    lastUsedAt: g.lastUsedAt,
  }));
  return online.sort((a, b) => b.connectedAt.getTime() - a.connectedAt.getTime());
}
