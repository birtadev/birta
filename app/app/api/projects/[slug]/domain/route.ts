import { NextResponse } from "next/server";

import {
  bodyValue,
  domainAlreadyConnectedMessage,
  domainConnectedMessage,
  domainDisconnectWarning,
  domainDisconnectedMessage,
  domainInUseMessage,
  domainInvalidMessage,
  domainsUnavailableMessage,
  noDomainMessage,
} from "@/lib/publish";

import { connectOwnDomain, releaseOwnDomain } from "@/lib/domains/actions";
import { projectForRequest } from "@/lib/projects/http";
import { noSuchProjectText } from "@/lib/projects/refusals";
import { siteAddress } from "@/lib/projects/settings";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/** Read a `domain` string from the request body, or null if the body is unusable. */
async function readDomain(req: Request): Promise<string | null> {
  const body: unknown = await req.json().catch(() => null);
  const domain = bodyValue(body, "domain");
  return typeof domain === "string" ? domain : null;
}

/**
 * Connect the project to a domain in the pending state. The owner then
 * points their registrar at us and verifies separately. A project's own domain is the
 * owner's business, not a member's.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  const domain = await readDomain(req);
  if (domain === null) {
    return NextResponse.json({ error: domainInvalidMessage(), code: "invalid" }, { status: 400 });
  }

  // Every refusal keeps the code the panel's card switches on, and carries the shared
  // sentence beside it. A foreign project answers 404 like an unknown
  // one (non-probing).
  const outcome = await connectOwnDomain(reach.actor, reach.project, domain);
  switch (outcome.kind) {
    case "not-owner":
      // The address resolved a moment ago, so this is a deletion mid-call. Answered in
      // the words every surface uses for an address that reaches nothing, and under the
      // code the clients classify it by.
      return NextResponse.json(
        {
          error: await noSuchProjectText(reach.actor.userId, slug),
          code: "no_such_project",
        },
        { status: 404 },
      );
    case "invalid":
      return NextResponse.json({ error: domainInvalidMessage(), code: "invalid" }, { status: 400 });
    case "unavailable":
      return NextResponse.json({ error: domainsUnavailableMessage(), code: "unavailable" }, { status: 409 });
    case "project-has-domain":
      return NextResponse.json(
        { error: domainAlreadyConnectedMessage(outcome.domain), code: "project-has-domain" },
        { status: 409 },
      );
    case "taken":
      return NextResponse.json(
        { error: domainInUseMessage(outcome.domain), code: "taken" },
        { status: 409 },
      );
    case "connected":
      return NextResponse.json(
        {
          domain: outcome.domain,
          status: "pending",
          // The server's sentence, the one the agent's tool prints: it carries the
          // registrar values, and those are this deployment's to state.
          message: domainConnectedMessage(
            outcome.domain,
            siteAddress(reach.project),
            outcome.registrar,
          ),
        },
        { status: 201 },
      );
  }
}

/**
 * Disconnect the project's domain: the site stops opening on it and the
 * domain is freed for reuse. Hard delete, unlike a project's frozen name.
 *
 * The panel asks the person in the browser before it sends this: that is
 * "the owner said yes", and the gate that acts on it lives in the shared core.
 */
export async function DELETE(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  // The panel puts the question in the browser before it sends anything.
  const outcome = await releaseOwnDomain(reach.actor, reach.project, "asked-in-browser");
  const address = siteAddress(reach.project);
  switch (outcome.kind) {
    case "no-domain":
      return NextResponse.json(
        { error: noDomainMessage(reach.project.name, address), code: "no_domain" },
        { status: 404 },
      );
    case "needs-confirmation":
      return NextResponse.json(
        {
          error: domainDisconnectWarning(outcome.domain, address),
          code: "confirm_required",
        },
        { status: 409 },
      );
    case "disconnected":
      return NextResponse.json({
        status: "disconnected",
        message: domainDisconnectedMessage(outcome.domain, address),
      });
  }
}
