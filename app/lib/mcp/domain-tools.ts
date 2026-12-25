// The online connection's own-domain tools: connect, check, let go.
//
// The rules stay the domain's — one domain per project, an active domain is
// unique across the service, waiting reserves nothing, the check runs only when it is
// asked for, TLS follows a successful check by itself, and the standard address works
// throughout. This file is the wording of those outcomes for a model; the outcomes
// themselves come from lib/domains/actions.ts, which the panel's routes call too.

import {
  domainAlreadyConnectedMessage,
  domainCheckedMessage,
  domainCheckTooSoonMessage,
  domainChecksTooManyMessage,
  domainConnectedMessage,
  domainDisconnectWarning,
  domainDisconnectedMessage,
  domainInUseMessage,
  domainInvalidMessage,
  domainsUnavailableMessage,
  domainTakenMessage,
  noDomainMessage,
} from "@/lib/publish";

import { checkOwnDomain, connectOwnDomain, releaseOwnDomain } from "@/lib/domains/actions";
import { agentActor } from "@/lib/product-events/events";
import { registrarTarget, siteAddress } from "@/lib/projects/settings";

import { noSuchProject, ownedProject, type ToolText } from "./shared";

/**
 * Connect a domain the owner controls, in the waiting state. The answer
 * carries the registrar values verbatim: the owner copies them into somebody else's
 * control panel, so nothing about them may be reworded.
 */
export async function connectDomainTool(
  ownerId: string,
  slug: string,
  domain: string,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const outcome = await connectOwnDomain(agentActor(ownerId), reach.project, domain);
  switch (outcome.kind) {
    case "not-owner":
      return await noSuchProject(ownerId, slug);
    case "invalid":
      return { text: domainInvalidMessage(), isError: true };
    case "unavailable":
      return { text: domainsUnavailableMessage(), isError: true };
    case "project-has-domain":
      return { text: domainAlreadyConnectedMessage(outcome.domain), isError: true };
    case "taken":
      return { text: domainInUseMessage(outcome.domain), isError: true };
    case "connected":
      return {
        text: domainConnectedMessage(outcome.domain, siteAddress(reach.project), outcome.registrar),
        isError: false,
      };
  }
}

/**
 * Check the project's domain on demand — the only thing that makes it
 * live. A check that finds nothing is a normal answer, not a failure; a check refused
 * by the frequency window is not a check at all and leaves the domain alone.
 */
export async function verifyDomainTool(ownerId: string, slug: string): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const outcome = await checkOwnDomain(agentActor(ownerId), reach.project);
  const address = siteAddress(reach.project);
  switch (outcome.kind) {
    case "no-domain":
      return { text: noDomainMessage(reach.project.name, address), isError: true };
    case "too-soon":
      return { text: domainCheckTooSoonMessage(outcome.domain, outcome), isError: true };
    case "too-many":
      return { text: domainChecksTooManyMessage(), isError: true };
    case "unavailable":
      return { text: domainsUnavailableMessage(), isError: true };
    case "taken":
      return { text: domainTakenMessage(outcome.domain), isError: true };
    case "checked":
      // Which of the three sentences a completed check gets is the shared renderer's
      // decision, not this surface's.
      return {
        text: domainCheckedMessage(
          {
            domain: outcome.domain,
            verified: outcome.verified,
            active: outcome.status === "active",
            seen: outcome.seen,
          },
          address,
          registrarTarget(reach.project, address),
        ),
        isError: false,
      };
  }
}

/**
 * Let the project's domain go. The first call changes nothing and says
 * what would happen; only a repeat call carrying the confirmation does it — the gate
 * itself is in the shared core, so this surface cannot lose it.
 */
export async function disconnectDomainTool(
  ownerId: string,
  slug: string,
  confirm?: boolean,
): Promise<ToolText> {
  const reach = await ownedProject(ownerId, slug);
  if ("refusal" in reach) return reach.refusal;

  const address = siteAddress(reach.project);
  const outcome = await releaseOwnDomain(
    agentActor(ownerId),
    reach.project,
    confirm === true ? "flag-on-this-call" : "not-given",
  );
  switch (outcome.kind) {
    case "no-domain":
      return { text: noDomainMessage(reach.project.name, address), isError: true };
    case "needs-confirmation":
      return { text: domainDisconnectWarning(outcome.domain, address), isError: true };
    case "disconnected":
      return { text: domainDisconnectedMessage(outcome.domain, address), isError: false };
  }
}
