// Manual domain verification: does the owner's domain point at us?
//
// The zone's own name servers are asked first. A recursive resolver keeps the old answer
// for as long as the record's TTL says, so an owner who had just fixed the record at the
// registrar kept hearing "does not point at us yet" from a check that never left our
// resolver's cache. The recursive lookup stays as the fallback for zones whose servers
// cannot be reached from here.

import { promises as dns } from "node:dns";
import { BlockList } from "node:net";

import { logQuietly } from "@/lib/logger";

// Injectable so tests can drive the outcome without real DNS. Each returns the domain's
// IPv4 addresses and throws when there are none or the lookup failed.
export interface DomainLookups {
  authoritative: (domain: string) => Promise<string[]>;
  recursive: (domain: string) => Promise<string[]>;
}

/** What one check saw: whether our address is among the domain's, and the addresses themselves. */
export interface DomainRecords {
  verified: boolean;
  // What the domain answered with, for the answer to quote; empty when it has no address yet.
  seen: string[];
}

// One slow name server must not hold a tool call: the fallback is right behind it.
const AUTHORITATIVE_TIMEOUT_MS = 2000;
// Zones list up to a dozen servers; any of them is the source of truth.
const MAX_NAME_SERVERS = 3;

// A zone's owner decides what its NS names resolve to, so those addresses are untrusted:
// a query must never leave for a loopback, private or link-local host on their word.
const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const) {
  NOT_PUBLIC.addSubnet(net, bits);
}

/** Whether a name server's address is one a query may be sent to. */
export function isPublicAddress(address: string): boolean {
  return !NOT_PUBLIC.check(address);
}

/** The name servers of the closest zone the domain sits in, as addresses. */
async function zoneServers(domain: string): Promise<string[]> {
  const labels = domain.split(".");
  // From the domain itself up to the registrable name, never the bare TLD.
  for (let i = 0; i < labels.length - 1; i += 1) {
    let names: string[];
    try {
      names = await dns.resolveNs(labels.slice(i).join("."));
    } catch {
      continue;
    }
    const found = await Promise.all(
      names.slice(0, MAX_NAME_SERVERS).map(async (name) => {
        try {
          return await dns.resolve4(name);
        } catch {
          return [];
        }
      }),
    );
    return found.flat().filter(isPublicAddress);
  }
  return [];
}

/** The domain's addresses as its own zone answers them, with no cache in between. */
async function authoritativeAddresses(domain: string): Promise<string[]> {
  const servers = await zoneServers(domain);
  if (servers.length === 0) throw new Error("no name servers found");
  const resolver = new dns.Resolver({ timeout: AUTHORITATIVE_TIMEOUT_MS, tries: 1 });
  resolver.setServers(servers);
  try {
    return await resolver.resolve4(domain);
  } catch {
    // A CNAME that leaves the zone (the "subdomain → project address" instruction): the
    // zone's server names the target and stops there, so the target is resolved the usual way.
    const [target] = await resolver.resolveCname(domain);
    if (target === undefined) throw new Error("no address record");
    return await dns.resolve4(target);
  }
}

const REAL_LOOKUPS: DomainLookups = { authoritative: authoritativeAddresses, recursive: dns.resolve4 };

/**
 * Whether the domain resolves to our edge IP, and what it resolves to. A resolution error
 * (NXDOMAIN, no A record, timeout) is a normal "not pointing at us yet" — never an error
 * to the owner, so it reads as nothing seen and the domain stays pending. It is logged:
 * a check that swallowed its errors left nothing to tell a typo from a resolver failure.
 */
export async function checkDomainRecords(
  domain: string,
  targetIp: string,
  lookups: DomainLookups = REAL_LOOKUPS,
): Promise<DomainRecords> {
  for (const via of ["authoritative", "recursive"] as const) {
    try {
      const seen = await lookups[via](domain);
      if (seen.length > 0) return { verified: seen.includes(targetIp), seen };
    } catch (e: unknown) {
      logQuietly("warn", "domain_check.resolve_failed", {
        domain,
        via,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return { verified: false, seen: [] };
}
