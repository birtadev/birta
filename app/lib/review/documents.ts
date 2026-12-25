// Threads on markdown document pages: which document a thread's page
// shows and what its block said in the source. Worked out on the server from the
// stored document, never taken from the page — the widget only names the block.

import { siteRootPrefix } from "@/lib/validation";
import { eq } from "drizzle-orm";

import { getS3Config } from "@/lib/config";
import { getDb } from "@/lib/db";
import { project } from "@/lib/db/schema";
import { blockAt, blockSource, DOC_SELECTOR_ROOT } from "@/lib/documents/blocks";
import { documentPathForPage } from "@/lib/documents/paths";
import { documentTree, type DocumentTree } from "@/lib/documents/render";
import { logger } from "@/lib/logger";
import type { VersionRow } from "@/lib/projects/repo";
import { getS3Client, statOrNull, versionPrefix } from "@/lib/s3";

import type { ThreadDocument } from "./repo";

// The one version a set of lookups reads from: its served files sit under this prefix.
interface SiteFiles {
  exists: (rel: string) => Promise<boolean>;
  read: (rel: string) => Promise<Uint8Array | null>;
}

/** The served files of one version, as the page the reviewer looked at was drawn from. */
async function siteFiles(version: VersionRow): Promise<SiteFiles | null> {
  const [row] = await getDb()
    .select({ slug: project.slug })
    .from(project)
    .where(eq(project.id, version.projectId))
    .limit(1);
  if (row === undefined) return null;
  const s3 = getS3Config();
  const sites = getS3Client(s3, s3.S3_BUCKET);
  const prefix = versionPrefix(row.slug, version.token);
  return {
    exists: async (rel) => (await statOrNull(sites.file(`${prefix}${rel}`))) !== null,
    read: async (rel) => {
      const file = sites.file(`${prefix}${rel}`);
      if ((await statOrNull(file)) === null) return null;
      return new Uint8Array(await file.arrayBuffer());
    },
  };
}

/**
 * The document and block a new thread sits on, or null when its page is not a
 * markdown document or the block address resolves to nothing there (a page loaded
 * before the document changed under it) — the thread is opened either way, a failed
 * storage read included: the remark matters more than the pointer to its source.
 */
export async function threadDocument(
  version: VersionRow,
  page: string,
  selector: string,
): Promise<ThreadDocument | null> {
  if (!selector.startsWith(`${DOC_SELECTOR_ROOT} > `)) return null;
  try {
    return await locateBlock(version, page, selector);
  } catch (e: unknown) {
    logger.warn("review.thread_document_failed", {
      version: version.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

/** The lookup behind threadDocument, free to throw on a storage failure. */
async function locateBlock(
  version: VersionRow,
  page: string,
  selector: string,
): Promise<ThreadDocument | null> {
  const files = await siteFiles(version);
  if (files === null) return null;
  const path = await documentPathForPage(page, files.exists);
  if (path === null) return null;
  const bytes = await files.read(path);
  if (bytes === null) return null;
  const block = blockSource(documentTree(bytes, path), selector);
  return block === null ? null : { path, block };
}

/** What an agent reads about a thread's document: the path only while the block is there. */
export interface AgentThreadDocument {
  path: string | null;
  block: string;
}

/**
 * For each thread on a document page, where it is in the version NOW:
 * the document path while the block its address names is still in that document,
 * and no path once the block is gone. The path is the one the agent's file tools
 * take — from the package root, so a site inside a build folder carries its prefix.
 * Each document is read once however many threads sit on it. A document that cannot
 * be read leaves its threads without this part rather than failing the whole list.
 */
export async function agentThreadDocuments(
  version: VersionRow,
  threads: Array<{ id: string; selector: string; document: ThreadDocument | null }>,
): Promise<Map<string, AgentThreadDocument>> {
  const out = new Map<string, AgentThreadDocument>();
  const placed = threads.filter((thread) => thread.document !== null);
  if (placed.length === 0) return out;
  const files = await siteFiles(version);
  const trees = new Map<string, DocumentTree | null | "unreadable">();
  for (const thread of placed) {
    const document = thread.document;
    if (document === null) continue;
    // A gone document is cached as null, so only a path never looked at is read.
    let tree = trees.get(document.path);
    if (tree === undefined) {
      tree = await readTree(files, version, document.path);
      trees.set(document.path, tree);
    }
    if (tree === "unreadable") continue;
    const here = tree !== null && blockAt(tree, thread.selector) !== null;
    out.set(thread.id, {
      path: here ? `${siteRootPrefix(version.siteRoot)}${document.path}` : null,
      block: document.block,
    });
  }
  return out;
}

/** One document of the version as a tree: null when it is gone, "unreadable" when storage failed. */
async function readTree(
  files: SiteFiles | null,
  version: VersionRow,
  path: string,
): Promise<DocumentTree | null | "unreadable"> {
  try {
    const bytes = files === null ? null : await files.read(path);
    return bytes === null ? null : documentTree(bytes, path);
  } catch (e: unknown) {
    logger.warn("review.agent_document_failed", {
      version: version.id,
      error: e instanceof Error ? e.message : String(e),
    });
    return "unreadable";
  }
}
