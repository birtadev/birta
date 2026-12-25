// Version fixtures. The product only ever puts a version live by
// filling a draft and publishing it, so `publishPackage` walks that path; a test that
// just needs history behind it writes the row directly with `recordVersion`, which
// lives here rather than in the repo because no surface creates a version that way.

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { publication } from "@/lib/db/schema";
import { publishDraftVersion, type PublishDraftOutcome } from "@/lib/publish/draft";
import { uploadDraftPackage } from "@/lib/publish/upload";
import {
  isVersionRow,
  nextVersionNumber,
  type Project,
  type VersionRow,
} from "@/lib/projects/repo";

/**
 * Write a row that is born published: the number comes from the project's counter
 * (so it is never reused), the token becomes the version's identifier everywhere,
 * `authorId` is who uploaded it and `bytes` is what it weighs.
 * Storage is not touched — a test that needs the files lays them out itself.
 */
export async function recordVersion(
  projectId: string,
  description: string | null,
  siteRoot: string,
  authorId: string,
  bytes: number,
): Promise<VersionRow> {
  const [row] = await getDb()
    .insert(publication)
    .values({
      id: randomUUID(),
      projectId,
      status: "success",
      description,
      siteRoot,
      authorId,
      bytes,
      publishedAt: sql`now()`,
      token: randomUUID(),
      version: await nextVersionNumber(projectId),
    })
    .returning();
  if (!row || !isVersionRow(row)) throw new Error("Version insert returned no usable row");
  return row;
}

/** Upload a package into the project's draft and publish it, as an agent would. */
export async function publishPackage(
  project: Project,
  entries: Record<string, Uint8Array>,
  siteRoot: string,
  authorId: string,
  description: string | null = null,
): Promise<PublishDraftOutcome> {
  const stored = await uploadDraftPackage(project, entries, siteRoot, description, authorId);
  if (stored.kind !== "stored") {
    throw new Error(`Upload did not store the package: ${stored.kind}`);
  }
  return await publishDraftVersion(project, stored.version, description);
}
