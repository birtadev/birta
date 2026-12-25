"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { Mail } from "lucide-react";
import { useState } from "react";

import { DEFAULT_MEMBER_ROLE, type MemberRole } from "@/lib/publish/projects-access";

import { useMailEnabled } from "@/components/mail-context";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";

import { RoleMenu, sendChange, useRoleLabels } from "../access-controls";

// The people half of the access block: the invite field, the owner,
// the members and the invitations, each with what the reader may do to them.

/** One person in the list, as the server hands them over. */
export interface AccessPerson {
  userId: string;
  email: string;
  // The account's own name, empty when it never set one.
  name: string;
}

/** A member with the role they hold. */
export interface AccessMember extends AccessPerson {
  role: MemberRole;
}

/** An invitation to an email nobody has signed up with yet. */
export interface AccessInvite {
  id: string;
  email: string;
  role: MemberRole;
}

/** The panel API base for this project's people. */
function accessUrl(slug: string): string {
  return `/api/projects/${encodeURIComponent(slug)}/access`;
}

/** Invite by email with a role — the owner's field above the list. */
export function InviteForm({ projectSlug }: { projectSlug: string }): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>(DEFAULT_MEMBER_ROLE);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** The refusals the owner can act on, each saying what to do next. */
  function messageForCode(code: string | undefined): string {
    if (code === "own_project") return t`This is your project.`;
    if (code === "already_granted") return t`That person already has access. Change their role in the list.`;
    if (code === "already_invited") return t`That email is already invited. Change its role in the list.`;
    if (code === "no_email") return t`Enter an email.`;
    if (code === "too_many") return t`Too many attempts. Please try again in a moment.`;
    return t`Could not send the invitation. Please try again.`;
  }

  async function invite(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(accessUrl(projectSlug), "POST", { email, role });
      if (sent.ok) {
        setEmail("");
        router.refresh();
        return;
      }
      setError(messageForCode(sent.code));
    } catch (_e: unknown) {
      setError(t`Could not send the invitation. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="flex flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void invite();
      }}
    >
      {/* Row and message in one gap-less wrapper: a collapsed error is a zero-height
          child, so a gap here would reserve space under the input for good. */}
      <div className="flex flex-wrap gap-2">
        <Input
          type="email"
          value={email}
          autoComplete="off"
          spellCheck={false}
          aria-label={t`Email of the person to invite`}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t`name@example.com`}
          className="min-w-48 flex-1"
        />
        <RoleMenu label={t`Role for the invitation`} value={role} onChange={setRole} className="h-9 border" />
        <Button type="submit" disabled={pending || email.trim().length === 0}>
          <Trans>Invite</Trans>
        </Button>
      </div>
      <FieldError message={error} className="pt-3" />
    </form>
  );
}

/** Up to two letters for the avatar: from the name when set, else from the email. */
function initials(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length >= 2) return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return email.slice(0, 2).toUpperCase();
}

/**
 * One row: an avatar, the name over the email (the email alone when no name is set),
 * whether that is you, and what can be done to it. An invitation has no account yet,
 * so its avatar is an envelope.
 */
export function PersonRow({
  email,
  name,
  isViewer,
  invited = false,
  note,
  action,
}: {
  email: string;
  name: string;
  isViewer: boolean;
  invited?: boolean;
  // What stands under the email: "invite sent" or "invited", or nothing.
  note?: React.ReactNode;
  // The right-hand side: a role menu, a role word or the member's own "Leave".
  action?: React.ReactNode;
}): React.JSX.Element {
  const titled = name !== "" && name !== email;
  return (
    <li className="flex min-w-0 items-center gap-3 py-2">
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
      >
        {invited ? <Mail className="size-4" /> : initials(name, email)}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium">{titled ? name : email}</span>
          {isViewer && (
            <span className="shrink-0 text-xs text-muted-foreground">
              <Trans>you</Trans>
            </span>
          )}
        </span>
        {titled && <span className="truncate text-xs text-muted-foreground">{email}</span>}
        {note !== undefined && <span className="truncate text-xs text-amber-700 dark:text-amber-400">{note}</span>}
      </span>
      {action !== undefined && action !== null && <span className="shrink-0">{action}</span>}
    </li>
  );
}

/** A role that cannot be changed from here, set like the menus so the column aligns. */
function RoleWord({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="px-2 text-sm text-muted-foreground">{children}</span>;
}

/**
 * The owner's control on a member's or an invitation's row: one role menu that also
 * holds "Remove access". Both are reversible from the same place, so neither asks to
 * confirm.
 */
export function OwnerRowControls({
  url,
  role,
  label,
}: {
  // The row's own API address: a member's by account, an invitation's by id.
  url: string;
  role: MemberRole;
  label: string;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [value, setValue] = useState(role);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: MemberRole): Promise<void> {
    const previous = value;
    setValue(next);
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(url, "PATCH", { role: next });
      if (sent.ok) {
        router.refresh();
        return;
      }
      setValue(previous);
      setError(t`Could not change the role. Please try again.`);
    } catch (_e: unknown) {
      setValue(previous);
      setError(t`Could not change the role. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  async function revoke(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(url, "DELETE");
      if (sent.ok) {
        router.refresh();
        return;
      }
      setError(t`Could not take the access away. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not take the access away. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="flex flex-col items-end">
      <RoleMenu
        label={label}
        value={value}
        disabled={pending}
        onChange={(next) => void change(next)}
        onRemove={() => void revoke()}
      />
      <FieldError message={error} className="pt-1" />
    </span>
  );
}

/** The list itself, with the controls the reader's role allows. */
export function PeopleList({
  projectSlug,
  owning,
  owner,
  members,
  invites,
  viewerId,
}: {
  projectSlug: string;
  owning: boolean;
  owner: AccessPerson;
  members: AccessMember[];
  invites: AccessInvite[];
  viewerId: string;
}): React.JSX.Element {
  const { t } = useLingui();
  const roles = useRoleLabels();
  const mail = useMailEnabled();
  return (
    <ul className="flex flex-col">
      <PersonRow
        email={owner.email}
        name={owner.name}
        isViewer={owner.userId === viewerId}
        action={
          <RoleWord>
            <Trans>owner</Trans>
          </RoleWord>
        }
      />
      {members.map((member) => (
        <PersonRow
          key={member.userId}
          email={member.email}
          name={member.name}
          isViewer={member.userId === viewerId}
          action={
            owning ? (
              <OwnerRowControls
                url={`${accessUrl(projectSlug)}/${encodeURIComponent(member.userId)}`}
                role={member.role}
                label={t`Role of ${member.email}`}
              />
            ) : (
              <RoleWord>{roles[member.role]}</RoleWord>
            )
          }
        />
      ))}
      {invites.map((invite) => (
        <PersonRow
          key={invite.id}
          email={invite.email}
          name=""
          isViewer={false}
          invited
          note={mail ? <Trans>invite sent</Trans> : <Trans>invited</Trans>}
          action={
            owning ? (
              <OwnerRowControls
                url={`${accessUrl(projectSlug)}/invites/${encodeURIComponent(invite.id)}`}
                role={invite.role}
                label={t`Role of ${invite.email}`}
              />
            ) : (
              <RoleWord>{roles[invite.role]}</RoleWord>
            )
          }
        />
      ))}
    </ul>
  );
}

/** Leave a project someone shared with you — the member's own way out. */
export function LeaveButton({ projectSlug, userId }: { projectSlug: string; userId: string }): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function leave(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(`${accessUrl(projectSlug)}/${encodeURIComponent(userId)}`, "DELETE");
      if (sent.ok) {
        // The project is no longer theirs to open, so staying on its page would only
        // 404 on the next navigation.
        router.push(panelPath());
        router.refresh();
        return;
      }
      setError(t`Could not leave the project. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not leave the project. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  // Armed in one step, like deleting a project: leaving cannot be undone from here —
  // only the owner can give the access back.
  if (!confirming) {
    return (
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        <Trans>Leave project</Trans>
      </Button>
    );
  }

  return (
    <span className="flex flex-col items-end gap-2">
      <span className="text-sm text-muted-foreground">
        <Trans>Leave this project? Only its owner can give the access back.</Trans>
      </span>
      <span className="flex gap-2">
        <Button variant="destructive" size="sm" disabled={pending} onClick={() => void leave()}>
          <Trans>Leave</Trans>
        </Button>
        <Button variant="outline" size="sm" disabled={pending} onClick={() => setConfirming(false)}>
          <Trans>Cancel</Trans>
        </Button>
      </span>
      <FieldError message={error} />
    </span>
  );
}
