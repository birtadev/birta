import { NextResponse } from "next/server";

import {
  domainCheckedMessage,
  domainCheckTooSoonMessage,
  domainChecksTooManyMessage,
  domainsUnavailableMessage,
  domainTakenMessage,
  noDomainMessage,
} from "@/lib/publish";

import { checkOwnDomain } from "@/lib/domains/actions";
import { projectForRequest } from "@/lib/projects/http";
import { registrarTarget, siteAddress } from "@/lib/projects/settings";

interface RouteContext {
  params: Promise<{ slug: string }>;
}

/**
 * Verify the project's domain on demand: if it resolves to our edge, mark it
 * active (TLS is then issued on-demand on first visit); otherwise leave it pending. A
 * failed check is a normal "not pointing at us yet", not an error.
 *
 * The owner's action, like connecting the domain. Both frequency budgets
 * live in the shared core, so a check asked for in the panel and one asked for by the
 * agent's tool spend the same window on the same project.
 */
export async function POST(req: Request, ctx: RouteContext): Promise<NextResponse> {
  const { slug } = await ctx.params;
  const reach = await projectForRequest(req, slug, { ownerOnly: true, change: true });
  if ("response" in reach) return reach.response;

  const address = siteAddress(reach.project);
  const outcome = await checkOwnDomain(reach.actor, reach.project);
  switch (outcome.kind) {
    case "no-domain":
      return NextResponse.json(
        { error: noDomainMessage(reach.project.name, address), code: "no_domain" },
        { status: 404 },
      );
    case "too-soon":
      return NextResponse.json(
        {
          error: domainCheckTooSoonMessage(outcome.domain, outcome),
          code: "too_soon",
        },
        { status: 429 },
      );
    case "unavailable":
      return NextResponse.json({ error: domainsUnavailableMessage(), code: "unavailable" }, { status: 409 });
    case "too-many":
      return NextResponse.json(
        { error: domainChecksTooManyMessage(), code: "too_many" },
        { status: 429 },
      );
    case "taken":
      return NextResponse.json(
        {
          status: "pending",
          verified: false,
          code: "taken",
          error: domainTakenMessage(outcome.domain),
        },
        { status: 409 },
      );
    case "checked":
      return NextResponse.json({
        status: outcome.status,
        verified: outcome.verified,
        // The sentence the agent's tool prints too, chosen by the shared renderer: a
        // check that misses a live domain is not the same answer as one that misses a
        // waiting one, and which is which is not this route's decision to make.
        message: domainCheckedMessage(
          {
            domain: outcome.domain,
            verified: outcome.verified,
            active: outcome.status === "active",
            seen: outcome.seen,
          },
          address,
          registrarTarget(reach.project, address),
        ),
      });
  }
}
