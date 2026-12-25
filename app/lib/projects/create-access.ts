// What a creation says about access, read the same way by the
// panel's create form and the online agent: general access, the
// role by link, indexing and the people to invite with their roles.

import { eq } from "drizzle-orm";

import { bodyValue } from "@/lib/publish";
import { DEFAULT_MEMBER_ROLE, type MemberRole } from "@/lib/publish/projects-access";

import { getDb } from "@/lib/db";
import { user } from "@/lib/db/schema";
import { readGeneralAccessChange, type GeneralAccessChange } from "@/lib/visibility/general-access";

import { readInvites } from "./invites";

/** A creation's access, ready for the project row and the invitations after it. */
export interface CreateAccessFields {
  settings: GeneralAccessChange;
  invites: { email: string; role: MemberRole }[];
}

export type CreateAccessRefusal = "access_invalid" | "too_many_emails" | "emails_invalid";

/**
 * Read the access fields of a creation body. A value outside its set is refused rather
 * than read as the default: "anyone with the link" quietly becoming "invited only" — or
 * the other way round — is the silent fallback this exists to rule out. `emails` is the
 * older name of `invites`, a list of plain addresses, kept for clients that send it.
 */
export function readCreateAccess(body: unknown): CreateAccessFields | CreateAccessRefusal {
  const settings = readGeneralAccessChange({
    access: bodyValue(body, "access"),
    linkRole: bodyValue(body, "linkRole"),
    indexing: bodyValue(body, "indexing"),
  });
  if (settings === "invalid") return "access_invalid";
  const asked = bodyValue(body, "invites") ?? bodyValue(body, "emails");
  const named = readInvites(asked, DEFAULT_MEMBER_ROLE);
  if (named === "too_many") return "too_many_emails";
  if (named === "invalid") return "emails_invalid";
  return { settings, invites: named.invites };
}

/**
 * Whether the creator named their own email: the panel refuses it on the
 * spot, before anything is created, so the form keeps everything else typed.
 */
export async function namesOwnEmail(ownerId: string, invites: { email: string }[]): Promise<boolean> {
  if (invites.length === 0) return false;
  const [row] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, ownerId)).limit(1);
  if (row === undefined) return false;
  const own = row.email.toLowerCase();
  return invites.some((invite) => invite.email.toLowerCase() === own);
}
