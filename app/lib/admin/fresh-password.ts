// A password generated while creating an account, carried to that account's record in
// memory only: the record opens with it shown once, and nothing — not the
// address, not browser storage — keeps it after.

let pending: { userId: string; password: string } | null = null;

/** Leave the password for the record about to open. */
export function handOverPassword(userId: string, password: string): void {
  pending = { userId, password };
}

/** The password left for this record, if any. */
export function peekPassword(userId: string): string | null {
  return pending !== null && pending.userId === userId ? pending.password : null;
}

/** Drop the password left for this record, once the record has taken it into its window. */
export function forgetPasswordFor(userId: string): void {
  if (pending !== null && pending.userId === userId) pending = null;
}

// The invite link issued while creating an account travels the same way:
// in memory only, to the record about to open, which shows it once.

export interface FreshInvite {
  url: string;
  mailed: boolean;
  mailEnabled: boolean;
}

let pendingInvite: { userId: string; invite: FreshInvite } | null = null;

/** Leave the invite link for the record about to open. */
export function handOverInvite(userId: string, invite: FreshInvite): void {
  pendingInvite = { userId, invite };
}

/** The invite link left for this record, if any. */
export function peekInvite(userId: string): FreshInvite | null {
  return pendingInvite !== null && pendingInvite.userId === userId ? pendingInvite.invite : null;
}

/** Drop the invite link left for this record, once the record has taken it into its window. */
export function forgetInviteFor(userId: string): void {
  if (pendingInvite !== null && pendingInvite.userId === userId) pendingInvite = null;
}
