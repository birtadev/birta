/** Where a request's caller is read from when the configured header is not the whole answer. */
export interface CallerExtension {
  /** The caller's address, or null to read it from the configured header. */
  address(req: Request): string | null;
}
