// Data access for declared lead forms. Every surface reaches the table
// through here, the same way project operations go through lib/projects/repo.ts.

import { randomUUID } from "node:crypto";

import { and, asc, eq, sql } from "drizzle-orm";

import type { LeadFormField } from "@/lib/publish";

import { getDb } from "@/lib/db";
import { leadForm } from "@/lib/db/schema";

export type LeadFormRow = typeof leadForm.$inferSelect;

// The per-project key index, so a caller can tell "this project already has a
// form with that key" from any other unique violation. Matches leads-schema.ts.
export const FORM_KEY_CONSTRAINT = "lead_form_project_key_idx";

/** Every form of a project, oldest first — the order the panel and the tools show. */
export async function listForms(projectId: string): Promise<LeadFormRow[]> {
  return getDb()
    .select()
    .from(leadForm)
    .where(eq(leadForm.projectId, projectId))
    .orderBy(asc(leadForm.createdAt), asc(leadForm.id));
}

/**
 * One form of a project by key, matched exactly — the same comparison intake will
 * make when a submission names its form.
 */
export async function findForm(projectId: string, key: string): Promise<LeadFormRow | null> {
  const [row] = await getDb()
    .select()
    .from(leadForm)
    .where(and(eq(leadForm.projectId, projectId), eq(leadForm.key, key.trim())))
    .limit(1);
  return row ?? null;
}

/** How many forms the project already has — the limit check the caller owns. */
export async function countForms(projectId: string): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(leadForm)
    .where(eq(leadForm.projectId, projectId));
  return row?.count ?? 0;
}

/**
 * Declare a form. A key the project already uses trips the per-project key index;
 * the caller maps that violation to its wording.
 */
export async function createForm(
  projectId: string,
  key: string,
  label: string | undefined,
  fields: LeadFormField[],
): Promise<LeadFormRow> {
  const [row] = await getDb()
    .insert(leadForm)
    .values({ id: randomUUID(), projectId, key, label: label ?? null, fields })
    .returning();
  // INSERT ... RETURNING always yields the inserted row; guard the typing anyway.
  if (!row) throw new Error("Form insert returned no row");
  return row;
}

/**
 * Replace a form's composition wholesale, and its title when one was sent. An
 * absent label leaves the stored title alone: a change of fields must not quietly
 * drop the words the owner reads in the panel.
 */
export async function replaceForm(
  projectId: string,
  key: string,
  label: string | undefined,
  fields: LeadFormField[],
): Promise<LeadFormRow | null> {
  const [row] = await getDb()
    .update(leadForm)
    .set({ fields, updatedAt: new Date(), ...(label === undefined ? {} : { label }) })
    .where(and(eq(leadForm.projectId, projectId), eq(leadForm.key, key.trim())))
    .returning();
  return row ?? null;
}

/** Remove one declared form; false when the project had none under that key. */
export async function deleteForm(projectId: string, key: string): Promise<boolean> {
  const rows = await getDb()
    .delete(leadForm)
    .where(and(eq(leadForm.projectId, projectId), eq(leadForm.key, key.trim())))
    .returning({ id: leadForm.id });
  return rows.length > 0;
}

/**
 * Drop every form of a project. Deleting a project is a soft delete, so the FK
 * cascade never fires — the delete handler clears the rows explicitly, exactly as
 * it does for a connected domain.
 */
export async function deleteFormsForProject(projectId: string): Promise<void> {
  await getDb().delete(leadForm).where(eq(leadForm.projectId, projectId));
}
