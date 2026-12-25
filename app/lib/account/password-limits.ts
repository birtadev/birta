// The bounds of a password a person sets themselves, in their own module
// because the browser form needs them too and the server-side module reaches the database.

/** Shortest password accepted — Better Auth's own floor for a password it checks. */
export const MIN_PASSWORD_LENGTH = 8;
/** Longest — Better Auth refuses longer ones at sign-in, so they could never be used. */
export const MAX_PASSWORD_LENGTH = 128;
