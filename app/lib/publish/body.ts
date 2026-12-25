// Reading fields off a body nobody has validated — a request the server was handed,
// or a response the panel was handed back.
//
// Its own module, and exported from the package under its own subpath, because both
// ends of the same exchange need it: the server route that reads a creation's emails
// and the PANEL FORM that reads the refusal. Two copies of a guard is two chances for
// one of them to be the lenient one.
//
// The subpath is what makes the form reachable: this module depends on nothing at
// all, so it is safe to import from a client component.
// Keep it that way: an import added here is an import added to the panel's bundle.

/**
 * One property of a parsed body or response. Own properties only: a body may carry a
 * key called "constructor", and reading through the prototype chain would hand back an
 * inherited function as if it had been sent.
 */
export function bodyValue(body: unknown, key: string): unknown {
  if (typeof body !== "object" || body === null || !Object.hasOwn(body, key)) return undefined;
  return Reflect.get(body, key);
}

/** One string property, or null when absent or of another type. */
export function bodyString(body: unknown, key: string): string | null {
  const value = bodyValue(body, key);
  return typeof value === "string" ? value : null;
}
