/** Kinds of hosts a version adds under the sites domain. Read by the middleware: strings only, no I/O. */
export interface SiteHostsExtension {
  /** The route that serves this label's host, or null when the label is not an added kind. */
  route(label: string): string | null;
  /** Whether the path is already on such a route, so it is not routed again. */
  owns(pathname: string): boolean;
}
