// What an agent is told about a project's own domain: connecting it,
// what to set at the registrar, what each check found, and letting the domain go.
//
// The rules behind these sentences do not change here: one domain per
// project, an active domain unique across the whole service, waiting reserves nothing,
// the check runs only when it is asked for, the secure connection follows a successful
// check by itself, and the standard address works throughout.

import { registrarLines, type RegistrarTarget } from "./settings";

/** A domain in the waiting state, with what the owner does next. */
export function domainConnectedMessage(
  domain: string,
  address: string,
  registrar: RegistrarTarget,
): string {
  return [
    `${domain} is connected and waiting to be checked. The site does not open on it yet — ${address} works as before.`,
    "At the domain registrar, point the domain at us:",
    ...registrarLines(registrar),
    "When the owner has done that, call verify_domain. The check runs only when it is asked for.",
  ].join("\n");
}

/** The domain went live: TLS is ours to arrange, not the owner's. */
export function domainVerifiedMessage(domain: string, address: string): string {
  return [
    `${domain} points at us and is active: the site opens on it over a secure connection, which is set up automatically.`,
    `${address} keeps working too.`,
  ].join(" ");
}

/** A check that found nothing yet — a normal state, not a failure of the call. */
export function domainStillPendingMessage(
  domain: string,
  registrar: RegistrarTarget,
  seen?: readonly string[],
): string {
  return [
    `${domain} does not point at us yet, so it stays waiting to be checked and nothing changed.`,
    ...seenLines(seen),
    "At the domain registrar it needs one of:",
    ...registrarLines(registrar),
    "A registrar's change can take a while to spread. Call verify_domain again later.",
  ].join("\n");
}

/**
 * What the check saw the domain answer with. Without it "does not point at us" left the
 * owner guessing between a record not saved, a record pointing elsewhere and a leftover
 * old record beside the new one.
 */
function seenLines(seen: readonly string[] | undefined): string[] {
  if (seen === undefined) return [];
  if (seen.length === 0) return ["The check found no address record for it at all."];
  return [
    `The check saw it answering with: ${seen.join(", ")}. A record left from before has to be removed, not kept beside the new one.`,
  ];
}

/** The same domain went live elsewhere first; pending reserves nothing. */
export function domainTakenMessage(domain: string): string {
  return [
    `${domain} is already active on another project, so it was not activated here — waiting to be checked reserves nothing, and the first domain to be verified keeps it.`,
    "It stays connected to this project and waiting. Disconnect it to connect a different one.",
  ].join(" ");
}

/** What one on-demand check found, as it is then reported. */
export interface DomainCheckResult {
  domain: string;
  // Whether the resolver found the domain pointing at us on THIS check.
  verified: boolean;
  // Whether the domain is active now — a check that misses never demotes one.
  active: boolean;
  // The addresses the domain answered with on this check; absent when the surface has none.
  seen?: readonly string[];
}

/**
 * The sentence for a completed check. Three answers, and which of them a
 * check gets is decided HERE rather than at each connection: the sentences were already
 * shared, but a surface choosing between them on its own is the last place the two could
 * still tell an owner different things about the same outcome.
 */
export function domainCheckedMessage(
  result: DomainCheckResult,
  address: string,
  registrar: RegistrarTarget,
): string {
  if (result.verified) return domainVerifiedMessage(result.domain, address);
  // A domain that was already live keeps serving: said as such, because an owner who
  // heard "still waiting" would read it as their site being down.
  if (result.active) return domainCheckMissedActiveMessage(result.domain);
  return domainStillPendingMessage(result.domain, registrar, result.seen);
}

/**
 * The frequency refusal — not a failed check, and nothing was touched.
 *
 * Both numbers are quoted, never assumed: they are the answering deployment's
 * configuration, and a sentence naming one check a minute where the server allows three
 * in five would send an agent into a retry loop against text it had been given.
 */
export function domainCheckTooSoonMessage(
  domain: string,
  budget: { windowSeconds: number; max: number },
): string {
  const spent =
    budget.max === 1
      ? `This project's domain was checked less than ${budget.windowSeconds} seconds ago`
      : `This project's domain has been checked ${budget.max} times in the last ${budget.windowSeconds} seconds`;
  return [
    `${spent}, so this check did not run: ${domain} is unchanged and this does not count as a check that failed.`,
    `Wait ${budget.windowSeconds} seconds and call verify_domain again.`,
  ].join(" ");
}

/** The account's budget for checks across all of its projects, spent for now. */
export function domainChecksTooManyMessage(): string {
  return (
    "Too many domain checks from this account just now, so this one did not run and nothing " +
    "changed. Wait a moment and call verify_domain again."
  );
}

/**
 * A check that missed a domain which is already live. We never take a domain out of
 * service on a failed check (nothing is monitored automatically), so the
 * answer has to say the site is still opening on it.
 */
export function domainCheckMissedActiveMessage(domain: string): string {
  return [
    `${domain} did not answer as pointing at us this time, but it stays active and the site keeps opening on it — a check that misses never takes a domain out of service.`,
    "If the site really has stopped opening there, the record at the domain registrar is the place to look.",
  ].join(" ");
}

/** What disconnecting a domain does, said before anything is done. */
export function domainDisconnectWarning(domain: string, address: string): string {
  return [
    `Nothing has changed. Disconnecting ${domain} means the site stops opening on it; it will open at ${address}.`,
    "Tell the owner that, and call disconnect_domain again with confirm: true to go ahead.",
  ].join(" ");
}

/** The domain after it was let go — free to connect again, here or elsewhere. */
export function domainDisconnectedMessage(domain: string, address: string): string {
  return [
    `${domain} is disconnected: the site opens at ${address}.`,
    "The domain is free again and can be connected right away — to this project or another one.",
  ].join(" ");
}

/** There is no domain to check or disconnect — the empty state as an answer. */
export function noDomainMessage(projectName: string, address: string): string {
  return (
    `"${projectName}" has no own domain connected, so there is nothing to do. ` +
    `The site opens at ${address}; connect_domain adds a domain.`
  );
}

/**
 * A project already carrying a domain: one domain per project. The name is
 * null when a concurrent call won the row — then it is left out rather than invented.
 */
export function domainAlreadyConnectedMessage(domain: string | null): string {
  const which = domain === null ? "a domain of its own" : `the domain ${domain}`;
  return (
    `This project already has ${which}. A project carries one own domain: ` +
    "disconnect that one first, then connect the other."
  );
}

/** A domain that is not a domain — said with what a valid one looks like. */
/** The refusal on an instance of one address: it has no sites domain, so no project gets a domain of its own. */
export function domainsUnavailableMessage(): string {
  return (
    "Projects on this server cannot get a domain of their own: it opens every page on its " +
    "own single address. Tell the owner the project stays on the address it has."
  );
}

export function domainInvalidMessage(): string {
  return (
    "That is not a domain we can serve. Pass a hostname the owner controls, like example.com " +
    "or shop.example.com — not a link, not an address of ours."
  );
}

/** The domain is live on another project, so it cannot be connected here. */
export function domainInUseMessage(domain: string): string {
  return (
    `${domain} is already active on another project, so it cannot be connected here. ` +
    "One active domain belongs to one project across the whole service."
  );
}
