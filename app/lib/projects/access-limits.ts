// The one bound on a creation's email list, apart from the module that
// acts on it: the panel form has to know it to say "up to N" and to stop the person
// before the round trip, and a client component cannot import lib/projects/access.ts,
// which reaches for the database.

// Not a product rule — a person types two or three — but the list drives a lookup and
// a grant each, so it needs an end. Over it the creation is refused rather than
// truncated: quietly dropping the tail would hand back a success screen for colleagues
// who never got in.
export const MAX_CREATE_EMAILS = 20;
