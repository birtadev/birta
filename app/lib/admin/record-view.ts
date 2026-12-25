// What a person's record offers and marks, apart from the page so the
// rules are tested on their own.

/** One item of the record's "Actions" menu. */
export type PersonAction =
  | "generate_password"
  | "generate_new_password"
  | "remove_password"
  | "new_invite_link"
  | "ban"
  | "lift_ban";

/** The facts about an account the menu depends on. */
export interface ActionFacts {
  admin: boolean;
  banned: boolean;
  passwordIssued: boolean;
}

/** The menu as two groups: the ordinary items, and the ban items drawn last below a line. */
export interface ActionGroups {
  main: PersonAction[];
  ban: PersonAction[];
}

/** The items the record's "Actions" menu has for this account. */
export function personActions(facts: ActionFacts): ActionGroups {
  const main: PersonAction[] = [facts.passwordIssued ? "generate_new_password" : "generate_password"];
  if (facts.passwordIssued) main.push("remove_password");
  main.push("new_invite_link");
  const ban: PersonAction[] = [];
  if (facts.banned) ban.push("lift_ban");
  else if (!facts.admin) ban.push("ban");
  return { main, ban };
}

/** Which block mark a project row carries: its own block first, else the owner's ban. */
export function blockMark(ownBlock: boolean, ownerBanned: boolean): "blocked" | "owner_ban" | null {
  if (ownBlock) return "blocked";
  return ownerBanned ? "owner_ban" : null;
}
