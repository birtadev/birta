"use client";

import { Trans } from "@lingui/react/macro";
import { KeyRound, Link as LinkIcon, Link2, Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { CopyOutcome, useCopyLink } from "../../files/copy-link";
import { useRoleLabels } from "../access-controls";

import { GeneralForm, GeneralSummary, type GeneralSettings } from "./access-general";
import { InviteForm, LeaveButton, PeopleList, type AccessInvite, type AccessMember, type AccessPerson } from "./access-people";
import { RequestMoreButton, RequestsList, type AccessRequestRow } from "./access-requests";

/** Everything the block shows, as the server reads it for this reader. */
export interface AccessCardProps {
  projectSlug: string;
  viewerId: string;
  role: "owner" | AccessMember["role"];
  owner: AccessPerson;
  members: AccessMember[];
  invites: AccessInvite[];
  requests: AccessRequestRow[];
  settings: GeneralSettings;
  link: string;
  requestPending: boolean;
  // Blocked by an admin or its owner banned: nobody new is added and the
  // general access stays as it is; removing a member and leaving still work.
  blocked: boolean;
  // The anchor the band's sharing control and the feed link to.
  id?: string;
  className?: string;
}

/**
 * The project's access block — the same thing the menu's access window
 * shows. The owner invites, changes roles, decides requests and sets who opens the
 * site; a member reads all of it, sees their own role, can leave, and below "Can
 * edit" asks for access.
 *
 * The head carries what people come for most — the access label and "Copy link" —
 * and the body splits into people and "who opens the site", side by side when wide.
 *
 * A tile on the Settings tab, and on the project page itself before the first
 * publish, where there are no tabs yet to hold it.
 */
export function AccessCard(props: AccessCardProps): React.JSX.Element {
  const { projectSlug, role, settings } = props;
  const owning = role === "owner";
  const managing = owning && !props.blocked;
  const roles = useRoleLabels();
  return (
    <section id={props.id} className={cn("overflow-hidden rounded-xl border bg-card", props.className)}>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
        <h2 className="text-base font-semibold">
          <Trans>Access</Trans>
        </h2>
        <AccessChip settings={settings} />
        <span className="ml-auto flex min-w-0 items-center gap-2">
          <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">{hostOf(props.link)}</span>
          <CopyLinkButton url={props.link} />
        </span>
      </header>

      <div className="grid md:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3 p-4">
          <h3 className="text-sm font-medium text-muted-foreground">
            <Trans>People</Trans>
          </h3>
          {!owning && (
            <p className="text-sm">
              <Trans>Your role: {roles[role]}.</Trans>
            </p>
          )}
          {managing && <RequestsList projectSlug={projectSlug} requests={props.requests} />}
          {managing && <InviteForm projectSlug={projectSlug} />}
          <PeopleList
            projectSlug={projectSlug}
            owning={owning}
            owner={props.owner}
            members={props.members}
            invites={props.invites}
            viewerId={props.viewerId}
          />
          {!owning && (
            <div className="flex flex-wrap items-start justify-between gap-2">
              <RequestMoreButton projectSlug={projectSlug} role={role} alreadySent={props.requestPending} />
              <LeaveButton projectSlug={projectSlug} userId={props.viewerId} />
            </div>
          )}
        </div>

        {/* A sunken column: this is a setting of the project, not one more person. */}
        <div className="flex min-w-0 flex-col gap-3 border-t bg-muted/30 p-4 md:border-t-0 md:border-l">
          <h3 className="text-sm font-medium text-muted-foreground">
            <Trans>Who opens the site</Trans>
          </h3>
          {managing ? (
            <GeneralForm projectSlug={projectSlug} settings={settings} />
          ) : (
            <GeneralSummary settings={settings} />
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The project address without its scheme, shown beside "Copy link" so it is clear what
 * is copied: a host, or a host and a path on an instance of one address.
 */
function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname === "/" ? parsed.host : `${parsed.host}${parsed.pathname}`;
  } catch (_e: unknown) {
    return url;
  }
}

/** The label the menu's access button wears: Private / Link / Password. */
function AccessChip({ settings }: { settings: GeneralSettings }): React.JSX.Element {
  if (settings.access === "invited") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        <Lock className="size-3" aria-hidden />
        <Trans>Private</Trans>
      </span>
    );
  }
  if (settings.passwordOn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
        <KeyRound className="size-3" aria-hidden />
        <Trans>Password</Trans>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand dark:bg-brand-bright/15 dark:text-brand-bright">
      <Link2 className="size-3" aria-hidden />
      <Trans>Link</Trans>
    </span>
  );
}

/** "Copy link": the project address, whatever the access. */
function CopyLinkButton({ url }: { url: string }): React.JSX.Element {
  const { state, copy } = useCopyLink(url);
  return (
    <span className="inline-flex items-center gap-2">
      <CopyOutcome state={state} url={url} />
      <Button variant="outline" size="sm" onClick={() => void copy()}>
        <LinkIcon className="size-4" aria-hidden />
        <Trans>Copy link</Trans>
      </Button>
    </span>
  );
}
