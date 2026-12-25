// What a draft's page asks once a second while live update is on: has
// anything in this draft changed at all? One cheap answer for the whole draft, so the
// page only goes on to fetch itself and its files when the answer moves.
//
// The stamp is a digest of the draft's stored files — every key with its entity tag
// and size — so any edit, upload, rename or deletion moves it. An edit to another page
// moves it too; the page then compares its own view and finds nothing, which is
// cheaper than teaching the server which files a page uses.

import { createHash } from "node:crypto";

import { count, eq, sql } from "drizzle-orm";

import { getS3Config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { reviewMessage, reviewThread } from "@/lib/db/schema";
import type { Project, VersionRow } from "@/lib/projects/repo";
import { getS3Client, listEntries, versionPrefix } from "@/lib/s3";

// Every open tab asks once a second; several tabs and reviewers on one draft would
// otherwise list the same prefix several times a second. Shorter than the asking
// interval, so a change is still seen on the next tick.
const STAMP_TTL_MS = 500;

// The answer for each draft asked about within a TTL — held while the listing is still
// in flight too, so tabs asking at the same moment share one listing.
const held = new Map<string, { stamp: Promise<string>; at: number }>();

/**
 * The stamp of what a page shows: a draft's files, or — on the project's address — the
 * published version itself, which a publish or a rollback replaces (live
 * update is always on there too). Null for anything else.
 */
export async function draftStamp(project: Project, version: VersionRow): Promise<string | null> {
  if (version.status !== "draft") return version.id === project.activePublicationId ? `v:${version.id}` : null;
  const now = Date.now();
  const cached = held.get(version.token);
  if (cached && now - cached.at < STAMP_TTL_MS) return await cached.stamp;

  // Bounded by the drafts asked about within a TTL; old ones are dropped as they lapse.
  for (const [token, value] of held) if (now - value.at >= STAMP_TTL_MS) held.delete(token);
  const entry = { stamp: listedStamp(project, version), at: now };
  held.set(version.token, entry);
  try {
    return await entry.stamp;
  } catch (e: unknown) {
    // A failed listing is not an answer to hand the next asker.
    if (held.get(version.token) === entry) held.delete(version.token);
    throw e;
  }
}

/** The digest of the draft's stored files as listed right now. */
async function listedStamp(project: Project, version: VersionRow): Promise<string> {
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const entries = await listEntries(sites, versionPrefix(project.slug, version.token));
  const hash = createHash("sha256");
  for (const entry of entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    hash.update(`${entry.key}\u0000${entry.eTag}\u0000${entry.size}\n`);
  }
  return hash.digest("base64url");
}

// The same sharing for the threads' stamp: every open tab of a project asks once a second.
const heldThreads = new Map<string, { stamp: Promise<string>; at: number }>();

/**
 * The stamp of a project's threads (what /state would draw): it moves on a new thread
 * or message, a deleted one, an edit, a notice, and a thread closed or reopened — so an
 * open page reloads the threads only when something in them changed, such as the
 * agent's answer to a mention.
 */
export async function threadsStamp(projectId: string): Promise<string> {
  const now = Date.now();
  const cached = heldThreads.get(projectId);
  if (cached && now - cached.at < STAMP_TTL_MS) return await cached.stamp;
  for (const [id, value] of heldThreads) if (now - value.at >= STAMP_TTL_MS) heldThreads.delete(id);
  const entry = { stamp: readThreadsStamp(projectId), at: now };
  heldThreads.set(projectId, entry);
  try {
    return await entry.stamp;
  } catch (e: unknown) {
    if (heldThreads.get(projectId) === entry) heldThreads.delete(projectId);
    throw e;
  }
}

/** The digest of every thread's state and of the project's messages as stored now. */
async function readThreadsStamp(projectId: string): Promise<string> {
  const db = getDb();
  const [[threads], [messages]] = await Promise.all([
    db
      .select({
        states: sql<string>`coalesce(string_agg(${reviewThread.id} || ':' || coalesce(${reviewThread.resolvedAt}::text, ''), ',' order by ${reviewThread.id}), '')`,
      })
      .from(reviewThread)
      .where(eq(reviewThread.projectId, projectId)),
    db
      .select({
        total: count(),
        last: sql<string>`coalesce(max(${reviewMessage.seq}), 0)::text`,
        edited: sql<string>`coalesce(max(${reviewMessage.editedAt})::text, '')`,
        notices: sql<string>`count(${reviewMessage.notice})::text`,
      })
      .from(reviewMessage)
      .innerJoin(reviewThread, eq(reviewMessage.threadId, reviewThread.id))
      .where(eq(reviewThread.projectId, projectId)),
  ]);
  const hash = createHash("sha256");
  hash.update(`${threads?.states ?? ""}\n${messages?.total ?? 0}:${messages?.last ?? ""}:${messages?.edited ?? ""}:${messages?.notices ?? ""}`);
  return hash.digest("base64url");
}
