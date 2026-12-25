import type { HostsExtension } from "@/lib/extension-points/hosts";

/** Under an instance's sites domain there are only projects and their versions. */
export const hosts: HostsExtension = {
  async opens(): Promise<boolean | null> {
    return null;
  },
};
