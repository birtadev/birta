/** Where the admin section lives; a module of its own so client components can link to it. */
import { panelPath } from "@/lib/panel/path";

export const ADMIN_PATH = panelPath("/admin");

/** A person's record in the admin section. */
export function adminPersonPath(userId: string): string {
  return `${ADMIN_PATH}/people/${encodeURIComponent(userId)}`;
}

/** The admin API every change in the section goes through. */
export const ADMIN_API = "/api/admin";

/** The subject a ban appeal email opens with, the same in every language. */
export const APPEAL_SUBJECT = "Account suspension appeal";
