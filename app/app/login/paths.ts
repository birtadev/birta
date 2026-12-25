// The two addresses the sign-in screen answers at.
//
// They live here rather than being spelled out where they are used: the form replaces
// the address as the owner moves between the steps, and the screen reads the address
// to pick the step it opens on — those two have to name the same pair of paths.

/** The screen itself: the address step, and the code that follows it. */
export const LOGIN_PATH = "/login";

/** The password step, handed out with a password that was issued outside the product. */
export const PASSWORD_LOGIN_PATH = "/login/password";
