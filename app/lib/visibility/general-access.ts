// Changing who opens a project: the general access, the role by
// link and indexing — one core for the panel's access block, the menu's access window
// and the agent's tools. The password is not here: only the owner sets it, in an
// access window (lib/visibility/password.ts).

import { and, eq, isNull } from "drizzle-orm";

import {
  parseGeneralAccess,
  parseLinkRole,
  type GeneralAccess,
  type LinkRole,
} from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import { project } from "@/lib/db/schema";
import type { Project } from "@/lib/projects/repo";

/** What a call changes; anything left out stays as it was. */
export interface GeneralAccessChange {
  generalAccess?: GeneralAccess;
  linkRole?: LinkRole;
  indexing?: boolean;
}

/**
 * The change a request body asks for, or "invalid" when a field it names is not one of
 * the allowed values — refused whole rather than half-applied. `null` and an absent
 * field both mean "leave it".
 */
export function readGeneralAccessChange(fields: {
  access: unknown;
  linkRole: unknown;
  indexing: unknown;
}): GeneralAccessChange | "invalid" {
  const change: GeneralAccessChange = {};
  if (fields.access !== undefined && fields.access !== null) {
    const access = parseGeneralAccess(fields.access);
    if (access === null) return "invalid";
    change.generalAccess = access;
  }
  if (fields.linkRole !== undefined && fields.linkRole !== null) {
    const role = parseLinkRole(fields.linkRole);
    if (role === null) return "invalid";
    change.linkRole = role;
  }
  if (fields.indexing !== undefined && fields.indexing !== null) {
    if (typeof fields.indexing !== "boolean") return "invalid";
    change.indexing = fields.indexing;
  }
  return change;
}

/**
 * Apply the change and hand back the project as it now is; null when the project went
 * meanwhile. An empty change is a read: the answer still says what is in force.
 */
export async function setGeneralAccess(target: Project, change: GeneralAccessChange): Promise<Project | null> {
  if (Object.keys(change).length === 0) return target;
  const [row] = await getDb()
    .update(project)
    .set(change)
    .where(and(eq(project.id, target.id), isNull(project.deletedAt)))
    .returning();
  return row ?? null;
}
