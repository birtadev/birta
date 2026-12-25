// The mark a request carries once it was let in on a viewer key. Its own
// module so the review surface can read it without pulling the path routes in.
// Set only in-process by lib/site/path-site.ts; middleware refuses a request that sends it.
export const KEYED_HEADER = "x-birta-keyed";
