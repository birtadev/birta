/** Hosts under the sites domain that are neither a project nor a version. */
export interface HostsExtension {
  /** Whether the label names something that opens; null when it is not this version's to answer. */
  opens(label: string): Promise<boolean | null>;
}
