import type { Metadata } from "next";
import { mailEnabled } from "@/lib/config";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { initOwnerLingui } from "@/app/i18n/initOwnerLingui";
import { AuthSurface } from "@/components/auth-surface";
import { getRequestSession } from "@/lib/auth-request";
import { roleInProject } from "@/lib/projects/access";
import { hasPendingRequest } from "@/lib/projects/access-requests";
import { siteAccessPath, siteHostOf } from "@/lib/review/gate";
import { resolveSiteHost } from "@/lib/visibility/site-host";

import { AccessRequestForm } from "./request-form";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The access request screen: the panel gate sends here someone signed in
 * whom the site's general access does not let in. It names the email they signed in
 * with and nothing of the project — not even its name, which is the owner's to share.
 */
export default async function AccessRequestPage({
  params,
}: {
  params: Promise<{ host: string }>;
}): Promise<React.JSX.Element> {
  await headers();
  const host = siteHostOf(decodeURIComponent((await params).host));
  if (host === null) notFound();
  const target = await resolveSiteHost(host);
  if (target === null) notFound();

  const gate = siteAccessPath(host, null);
  const session = await getRequestSession();
  if (!session) redirect(`/login?returnTo=${encodeURIComponent(gate)}`);
  // Let in since the gate sent them here — a grant, or the project opening by link:
  // the gate decides again rather than this screen asking for what they already have.
  const role = await roleInProject(session.user.id, target.project);
  const byLink = target.kind === "project" && target.project.generalAccess === "link";
  if (role !== null || byLink) redirect(gate);
  await initOwnerLingui();

  return (
    <AuthSurface>
      <AccessRequestForm
        host={host}
        email={session.user.email}
        alreadySent={await hasPendingRequest(target.project.id, session.user.id)}
        signInAgain={`/login?returnTo=${encodeURIComponent(gate)}`}
        mailEnabled={mailEnabled()}
      />
    </AuthSurface>
  );
}
