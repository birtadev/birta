// The "People" list: every account, newest first, 50 to a page, narrowed
// by a text found in the email or in the name, address or own domain of a project the
// account owns, and by one slice of the list with its count under that text.

import { and, desc, eq, exists, ilike, isNull, or, sql, type SQL } from "drizzle-orm";

import { clampPage } from "@/lib/admin/display";
import { getPublicConfig } from "@/lib/config";
import { getDb } from "@/lib/db";
import { panelAddressHost } from "@/lib/site/addresses";
import { accountBan, customDomain, project, user } from "@/lib/db/schema";

/** Rows on one page of the list. */
export const PEOPLE_PAGE_SIZE = 50;

/** One account as a list row shows it. */
export interface PersonRow {
  id: string;
  email: string;
  createdAt: Date;
  projectCount: number;
  banned: boolean;
  admin: boolean;
}

/** The ready-made slices over the list, in the order they are shown. */
export const PEOPLE_SLICES = ["all", "banned"] as const;
export type PeopleSlice = (typeof PEOPLE_SLICES)[number];

/** The slice an address names; an unknown or missing one is "all". */
export function sliceParam(value: string | string[] | undefined): PeopleSlice {
  const raw = Array.isArray(value) ? value[0] : value;
  return PEOPLE_SLICES.find((s) => s === raw) ?? "all";
}

/** One page of the list, the page actually shown, and the count of every slice under the text. */
export interface PeoplePage {
  rows: PersonRow[];
  // Accounts in the chosen slice under the text.
  total: number;
  // The requested page held to the last page of the result.
  page: number;
  counts: Record<PeopleSlice, number>;
}

/** The ILIKE pattern for "contains this text", with the pattern's own symbols escaped. */
export function containsPattern(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * A pasted address as the site part it names: no scheme, no path after the host — or,
 * on an instance of one address, where the project lives in the path, no trailing slash.
 */
function addressPart(text: string, inPath: boolean): string {
  const bare = text.replace(/^https?:\/\//i, "");
  return inPath ? bare.replace(/\/+$/, "") : bare.replace(/\/.*$/, "");
}

/** The condition an account meets when the text is in its email or one of its own projects. */
function matches(text: string): SQL | undefined {
  const needle = text.trim();
  if (needle === "") return undefined;
  const pattern = containsPattern(needle);
  // A site is found by its whole address too, pasted with or without the scheme.
  const { SITE_BASE_DOMAIN } = getPublicConfig();
  const address = containsPattern(addressPart(needle, SITE_BASE_DOMAIN === undefined));
  const siteHost =
    SITE_BASE_DOMAIN === undefined
      ? sql`${`${panelAddressHost()}/s/`} || ${project.slug}`
      : sql`${project.slug} || '.' || ${SITE_BASE_DOMAIN}`;
  const ownProject = and(eq(project.userId, user.id), isNull(project.deletedAt));
  const db = getDb();
  return or(
    ilike(user.email, pattern),
    exists(
      db
        .select({ one: sql`1` })
        .from(project)
        .where(and(ownProject, or(ilike(project.name, pattern), ilike(siteHost, address)))),
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(customDomain)
        .innerJoin(project, eq(project.id, customDomain.projectId))
        .where(and(ownProject, ilike(customDomain.domain, address))),
    ),
  );
}

// Written out with its table: a single-table select leaves columns bare, and a bare
// "id" inside a subquery is the subquery's own table.
const USER_ID = sql`"user"."id"`;

/** The slice conditions over an account row. */
function sliceConditions(): Record<PeopleSlice, SQL> {
  return {
    all: sql`true`,
    banned: sql`exists (select 1 from ${accountBan} where ${accountBan.userId} = ${USER_ID})`,
  };
}

/** One page of accounts matching the text in a slice, with every slice's count under the text. */
export async function listPeople(
  text: string,
  slice: PeopleSlice,
  page: number,
): Promise<PeoplePage> {
  const db = getDb();
  const where = matches(text);
  const slices = sliceConditions();
  const projectCount = sql<number>`(
    select count(*)::int from ${project}
    where ${project.userId} = ${USER_ID} and ${project.deletedAt} is null
  )`;
  /** One page of the slice's rows, newest first. */
  const readRows = (n: number) =>
    db
      .select({
        id: user.id,
        email: user.email,
        createdAt: user.createdAt,
        admin: user.isAdmin,
        projectCount,
        banned: slices.banned.mapWith(Boolean),
      })
      .from(user)
      .where(and(where, slices[slice]))
      .orderBy(desc(user.createdAt), desc(user.id))
      .limit(PEOPLE_PAGE_SIZE)
      .offset((n - 1) * PEOPLE_PAGE_SIZE);
  // The counts and the asked-for page are read together; only a page past the end is read again.
  const [[tally], asked] = await Promise.all([
    db
      .select({
        all: sql<number>`count(*)::int`,
        banned: sql<number>`(count(*) filter (where ${slices.banned}))::int`,
      })
      .from(user)
      .where(where),
    readRows(page),
  ]);
  const counts: Record<PeopleSlice, number> = {
    all: Number(tally?.all ?? 0),
    banned: Number(tally?.banned ?? 0),
  };
  const total = counts[slice];
  const shown = clampPage(page, total, PEOPLE_PAGE_SIZE);
  const rows = shown === page ? asked : await readRows(shown);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      email: r.email,
      createdAt: r.createdAt,
      projectCount: Number(r.projectCount),
      banned: r.banned === true,
      admin: r.admin,
    })),
    total,
    page: shown,
    counts,
  };
}
