// How an account is called on screen where its full email is not shown.

/** The nick of an account: its email before the @. */
export function accountNick(email: string): string {
  return email.split("@", 1)[0] || email;
}

/** Up to two initials for the round picture of an account, from its name or its nick. */
export function accountInitials(name: string): string {
  const words = name.split(/[\s._-]+/).filter((word) => word !== "");
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return picked.map((word) => [...word][0].toUpperCase()).join("");
}
