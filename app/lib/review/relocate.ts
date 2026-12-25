// Where each thread's pin sits on a version — the storage half of
// lib/review/anchor.ts and lib/review/placement.ts.
//
// On the draft a place is carried along every edit of it; a published version gets
// its places once, by search, the first time one is asked for, and keeps them: its
// files never change. Nothing here refuses anything — an edit or a new draft stands
// whatever happens to the places, and a place that could not be worked out is simply
// not written, so the thread reads as unplaced there and is tried again next time.

import { isMarkdownPath } from "@/lib/validation";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { getS3Config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { DOC_SELECTOR_ROOT, documentBlocks } from "@/lib/documents/blocks";
import { markdownEntryFor } from "@/lib/documents/paths";
import { documentTree } from "@/lib/documents/render";
import { reviewPlacement, reviewThread } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { getS3Client, listKeys, runBounded, S3_CONCURRENCY, versionPrefix } from "@/lib/s3";

import { carry, hunksBetween, type Hunk } from "./anchor";
import { fileOfPage, isPagePath, parsePage, search, type ElementPlace, type SiteDocs, type SiteDocuments } from "./placement";
import { soughtOf, type ReviewThreadRow } from "./repo";

/** A stored version, as much of it as reading its pages and writing its places takes. */
export interface PlacedVersion {
  projectId: string;
  slug: string;
  id: string;
  token: string;
}

/** A version of a project as the place search reads and writes it. */
export function placedVersion(
  project: { slug: string },
  version: { projectId: string; id: string; token: string },
): PlacedVersion {
  return { projectId: version.projectId, slug: project.slug, id: version.id, token: version.token };
}

/** What one served page became — null when it went — and, when the tool knows it, the exact edit. */
export interface PageChange {
  text: string | null;
  hunks?: Hunk[];
}

type PlacementRow = typeof reviewPlacement.$inferSelect;

/** Parse the pages among a version's served files, keyed by served path. */
export function siteFromFiles(files: Record<string, Uint8Array>): SiteDocs {
  const decoder = new TextDecoder();
  const site: SiteDocs = new Map();
  for (const [path, bytes] of Object.entries(files)) {
    if (isPagePath(path)) site.set(path, parsePage(decoder.decode(bytes)));
  }
  return site;
}

/** The pages among a version's served files as text, keyed by served path. */
export function pagesFromFiles(files: Record<string, Uint8Array>): Map<string, string> {
  const decoder = new TextDecoder();
  const pages = new Map<string, string>();
  for (const [path, bytes] of Object.entries(files)) {
    if (isPagePath(path)) pages.set(path, decoder.decode(bytes));
  }
  return pages;
}

/** Every page a stored version serves, read and parsed. Throws when storage cannot be read. */
export async function loadSite(projectSlug: string, token: string): Promise<SiteDocs> {
  const texts = await loadPages(projectSlug, token);
  return new Map([...texts].map(([file, html]) => [file, parsePage(html)]));
}

/**
 * The blocks of every markdown document a stored version holds — read only when some
 * thread looked for sits on a document page. Throws when storage cannot be read.
 */
async function loadDocuments(projectSlug: string, token: string, threads: ReviewThreadRow[]): Promise<SiteDocuments> {
  const documents: SiteDocuments = new Map();
  // Only the documents the sought blocks live in: a start page's document may stand
  // under its folder's index.html address.
  const wanted = new Set<string>();
  for (const thread of threads) {
    if (!thread.soughtSelector.startsWith(`${DOC_SELECTOR_ROOT} > `)) continue;
    const file = fileOfPage(thread.soughtPage);
    wanted.add(file);
    const entry = markdownEntryFor(file);
    if (entry !== null) wanted.add(entry);
  }
  if (wanted.size === 0) return documents;
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const prefix = versionPrefix(projectSlug, token);
  const keys = (await listKeys(sites, prefix)).filter(
    (key) => isMarkdownPath(key) && wanted.has(key.slice(prefix.length)),
  );
  await runBounded(
    keys.map((key) => async () => {
      const path = key.slice(prefix.length);
      const bytes = new Uint8Array(await sites.file(key).arrayBuffer());
      documents.set(path, documentBlocks(documentTree(bytes, path)));
    }),
    S3_CONCURRENCY,
  );
  return documents;
}

/** Every page a stored version serves, as text. Throws when storage cannot be read. */
export async function loadPages(projectSlug: string, token: string): Promise<Map<string, string>> {
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const prefix = versionPrefix(projectSlug, token);
  const keys = (await listKeys(sites, prefix)).filter((key) => isPagePath(key));
  const pages = new Map<string, string>();
  await runBounded(
    keys.map((key) => async () => {
      pages.set(key.slice(prefix.length), await sites.file(key).text());
    }),
    S3_CONCURRENCY,
  );
  return pages;
}

/**
 * Some pages of a stored version as text, null for a page it does not have — what an
 * edit is compared against, read before the edit is stored. Throws when storage cannot
 * be read.
 */
export async function readPages(
  projectSlug: string,
  token: string,
  files: string[],
): Promise<Map<string, string | null>> {
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const prefix = versionPrefix(projectSlug, token);
  const pages = new Map<string, string | null>();
  await runBounded(
    files.filter(isPagePath).map((file) => async () => {
      const object = sites.file(prefix + file);
      pages.set(file, (await object.exists()) ? await object.text() : null);
    }),
    S3_CONCURRENCY,
  );
  return pages;
}

/** The project's threads, each with its stored place on one version (null: none yet). */
async function threadsWithPlaces(
  projectId: string,
  publicationId: string,
): Promise<{ thread: ReviewThreadRow; row: PlacementRow | null }[]> {
  return getDb()
    .select({ thread: reviewThread, row: reviewPlacement })
    .from(reviewThread)
    .leftJoin(
      reviewPlacement,
      and(eq(reviewPlacement.threadId, reviewThread.id), eq(reviewPlacement.publicationId, publicationId)),
    )
    .where(eq(reviewThread.projectId, projectId));
}

/** A stored row read as a place, or null for "not on this version". */
function placeOfRow(row: PlacementRow): ElementPlace | null {
  if (!row.placed) return null;
  return { page: row.page ?? "", selector: row.selector ?? "", label: row.label ?? "" };
}

/**
 * Store places on a version. `replace` says whether a place already stored is
 * overwritten — true on the draft, whose places follow its edits; false on a published
 * version, whose place once found stays. On an actual version a pin
 * that stands somewhere is also what its thread looks for from now on.
 */
async function writePlaces(
  publicationId: string,
  places: Map<string, ElementPlace | null>,
  opts: { replace: boolean; actual: boolean },
): Promise<void> {
  if (places.size === 0) return;
  await getDb().transaction(async (tx) => {
    for (const [threadId, place] of places) {
      const values = {
        threadId,
        publicationId,
        placed: place !== null,
        page: place?.page ?? null,
        selector: place?.selector ?? null,
        label: place?.label ?? null,
      };
      const insert = tx.insert(reviewPlacement).values(values);
      const written = opts.replace
        ? await insert
            .onConflictDoUpdate({
              target: [reviewPlacement.threadId, reviewPlacement.publicationId],
              set: { placed: values.placed, page: values.page, selector: values.selector, label: values.label },
            })
            .returning({ threadId: reviewPlacement.threadId })
        : await insert.onConflictDoNothing().returning({ threadId: reviewPlacement.threadId });
      if (written.length === 0 || place === null || !opts.actual) continue;
      await tx
        .update(reviewThread)
        .set({ soughtPage: place.page, soughtSelector: place.selector, soughtLabel: place.label })
        .where(eq(reviewThread.id, threadId));
    }
  });
}

/** Drop the stored places of some threads on a version: they read as unplaced until worked out again. */
async function forgetPlaces(publicationId: string, threadIds: string[]): Promise<void> {
  if (threadIds.length === 0) return;
  await getDb()
    .delete(reviewPlacement)
    .where(and(eq(reviewPlacement.publicationId, publicationId), inArray(reviewPlacement.threadId, threadIds)));
}

/**
 * A thread's place carried along its page's edit, "search" when the edit cannot say,
 * "removed" when the element is known gone from its place — this edit took it away, or
 * an earlier one did and the thread is unplaced — or undefined to leave it be.
 */
function carried(
  row: PlacementRow,
  before: Map<string, string | null> | null,
  changes: Map<string, PageChange>,
): ElementPlace | "search" | "removed" | undefined {
  const place = placeOfRow(row);
  if (place === null) return "removed";
  const file = fileOfPage(place.page);
  const change = changes.get(file);
  if (change === undefined) return undefined;
  const old = before?.get(file);
  // The page went (deleted, or renamed to another), or what it was is unknown.
  if (change.text === null || old === null || old === undefined) return "search";
  const hunks = change.hunks ?? hunksBetween(old, change.text);
  if (hunks === null) return "search";
  const outcome = carry(old, change.text, hunks, place.selector);
  if (outcome.kind === "moved") return { page: place.page, selector: outcome.selector, label: outcome.label };
  // Not in the old static markup either: a script draws it, and the edit says nothing.
  if (outcome.kind === "unknown") return undefined;
  return "removed";
}

/**
 * Carry the draft's places along a change of its pages, once the
 * change is stored. `before` is those pages as they were (null when they could not be
 * read), `changes` what they became.
 *
 * `base` is the version whose places the pages start from: the draft itself for an
 * edit, the version on the project address for a draft that appears from an upload.
 * A thread without a place on the draft is searched for on every change, so a pin
 * whose element comes back returns by itself. Never throws: a failure leaves the
 * affected threads unplaced on the draft, to be worked out on the next change or read.
 */
export async function placeOnDraftChange(
  draft: PlacedVersion,
  base: string,
  before: Map<string, string | null> | null,
  changes: Map<string, PageChange>,
): Promise<void> {
  let affected: string[] = [];
  try {
    const [threads, own] = await Promise.all([
      threadsWithPlaces(draft.projectId, base),
      base === draft.id ? null : threadsWithPlaces(draft.projectId, draft.id),
    ]);
    // A draft that just appeared has no places of its own yet; one that already had
    // some (a retry) keeps them unless this change moves them.
    const ownRow = new Map((own ?? []).map(({ thread, row }) => [thread.id, row]));
    const places = new Map<string, ElementPlace | null>();
    const lookFor: { thread: ReviewThreadRow; removed: boolean }[] = [];
    for (const { thread, row } of threads) {
      if (row === null) {
        lookFor.push({ thread, removed: false });
        continue;
      }
      // A new draft whose base pages could not be read cannot tell what the upload
      // dropped, so every pin it would inherit is looked for on the draft itself.
      const verdict = before === null && base !== draft.id ? "search" : carried(row, before, changes);
      if (verdict === "search" || verdict === "removed") lookFor.push({ thread, removed: verdict === "removed" });
      else if (verdict !== undefined) places.set(thread.id, verdict);
      else if (base !== draft.id && !ownRow.get(thread.id)) places.set(thread.id, placeOfRow(row));
    }
    affected = [...places.keys(), ...lookFor.map(({ thread }) => thread.id)];
    if (lookFor.length > 0) {
      const [site, documents] = await Promise.all([
        loadSite(draft.slug, draft.token),
        loadDocuments(draft.slug, draft.token, lookFor.map(({ thread }) => thread)),
      ]);
      // An element the edit took away is looked for only by what it was called: its old
      // position now holds a neighbour, which is not it.
      for (const { thread, removed } of lookFor) {
        places.set(thread.id, search(soughtOf(thread), site, { inPlace: !removed, documents, block: thread.docBlock }));
      }
    }
    await writePlaces(draft.id, places, { replace: true, actual: true });
  } catch (e: unknown) {
    logger.warn("review.draft_placement_failed", {
      draftId: draft.id,
      error: e instanceof Error ? e.message : String(e),
    });
    await forgetPlaces(draft.id, affected).catch((err: unknown) => {
      logger.error("review.draft_placement_forget_failed", {
        draftId: draft.id,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }
}

/**
 * Start a draft copied from a version with that version's places: the
 * files are the same, so the pins are too — and, the draft being actual, they are what
 * the threads look for from now on. Threads the copied version had no place for yet
 * are worked out on the draft's first read.
 */
export async function copyPlaces(fromId: string, draftId: string): Promise<void> {
  const rows = await getDb().select().from(reviewPlacement).where(eq(reviewPlacement.publicationId, fromId));
  if (rows.length === 0) return;
  await getDb()
    .insert(reviewPlacement)
    .values(rows.map((row) => ({ ...row, publicationId: draftId })))
    .onConflictDoNothing();
  await adoptPlaces(draftId);
}

/**
 * Make a version's stored pins what their threads look for — for a
 * version that became actual with its places already known: a copied draft, or a
 * published version brought back to the address.
 */
export async function adoptPlaces(publicationId: string): Promise<void> {
  const rows = await getDb()
    .select()
    .from(reviewPlacement)
    .where(and(eq(reviewPlacement.publicationId, publicationId), eq(reviewPlacement.placed, true)));
  if (rows.length === 0) return;
  await getDb().transaction(async (tx) => {
    for (const row of rows) {
      const place = placeOfRow(row);
      if (place === null) continue;
      await tx
        .update(reviewThread)
        .set({ soughtPage: place.page, soughtSelector: place.selector, soughtLabel: place.label })
        .where(eq(reviewThread.id, row.threadId));
    }
  });
}

/**
 * Work out the places a version does not have yet, by search: the
 * moment a reviewer opens it while it is actual, or the agent reads its remarks, or —
 * on the draft — right after a thread appears elsewhere. What is found on a published
 * version stays. Never throws: a failure leaves those threads unplaced there, to be
 * tried again at the next such moment.
 */
export async function settlePlaces(version: PlacedVersion, actual: boolean): Promise<void> {
  try {
    const missing = await getDb()
      .select({ thread: reviewThread })
      .from(reviewThread)
      .leftJoin(
        reviewPlacement,
        and(eq(reviewPlacement.threadId, reviewThread.id), eq(reviewPlacement.publicationId, version.id)),
      )
      .where(and(eq(reviewThread.projectId, version.projectId), isNull(reviewPlacement.threadId)));
    if (missing.length === 0) return;
    const [site, documents] = await Promise.all([
      loadSite(version.slug, version.token),
      loadDocuments(version.slug, version.token, missing.map(({ thread }) => thread)),
    ]);
    const places = new Map<string, ElementPlace | null>();
    for (const { thread } of missing) {
      places.set(thread.id, search(soughtOf(thread), site, { documents, block: thread.docBlock }));
    }
    await writePlaces(version.id, places, { replace: false, actual });
  } catch (e: unknown) {
    logger.warn("review.settle_placement_failed", {
      publicationId: version.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
