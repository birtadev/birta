"use client";

import { useMailEnabled } from "@/components/mail-context";
import { Trans, useLingui } from "@lingui/react/macro";
import { CircleAlert, X } from "lucide-react";
import { useState } from "react";

import {
  DEFAULT_MEMBER_ROLE,
  type GeneralAccess,
  type LinkRole,
  type MemberRole,
} from "@/lib/publish/projects-access";

import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { MAX_CREATE_EMAILS } from "@/lib/projects/access-limits";
import { cn } from "@/lib/utils";

import { AccessRow, RoleMenu } from "../access-controls";

/** One invitation of the form: an email and the role it is invited to. */
export interface InviteRow {
  email: string;
  role: MemberRole;
}

/** The invitations the server is sent: each trimmed, empty ones dropped. */
export function filledInvites(rows: InviteRow[]): InviteRow[] {
  return rows
    .map((row) => ({ email: row.email.trim(), role: row.role }))
    .filter((row) => row.email !== "");
}

/** Whether two emails name the same mailbox, the way the server compares them. */
function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * The access part of the create form: "who opens the site" with the role
 * by link on the same line, and invitations with a role per email. No password here —
 * it is set in the access block once the project exists.
 *
 * Emails turn into tokens on Enter, a comma or leaving the field, each with its own
 * role menu; the owner's own email turns red at once instead of waiting for
 * the server to refuse the whole form.
 */
export function CreateAccessFields({
  access,
  onAccess,
  linkRole,
  onLinkRole,
  rows,
  onRows,
  ownEmail,
  error,
}: {
  access: GeneralAccess;
  onAccess: (next: GeneralAccess) => void;
  linkRole: LinkRole;
  onLinkRole: (next: LinkRole) => void;
  rows: InviteRow[];
  onRows: (next: InviteRow[]) => void;
  ownEmail: string;
  error: string | null;
}): React.JSX.Element {
  const { t } = useLingui();
  const mail = useMailEnabled();
  const [draft, setDraft] = useState("");
  const own = rows.find((row) => sameEmail(row.email, ownEmail));
  const full = rows.length >= MAX_CREATE_EMAILS;

  /** Turn whatever is typed into tokens; a pasted list splits on commas and spaces. */
  function commit(text: string): void {
    const fresh = text
      .split(/[\s,;]+/)
      .map((part) => part.trim())
      .filter((part) => part !== "" && !rows.some((row) => sameEmail(row.email, part)))
      // The same address twice in one paste is one token.
      .filter((part, at, all) => all.findIndex((other) => sameEmail(other, part)) === at);
    setDraft("");
    if (fresh.length === 0) return;
    const room = MAX_CREATE_EMAILS - rows.length;
    onRows([...rows, ...fresh.slice(0, room).map((email) => ({ email, role: DEFAULT_MEMBER_ROLE }))]);
  }

  /** Replace one token's role, keeping the rest in place. */
  function setRole(index: number, role: MemberRole): void {
    onRows(rows.map((row, at) => (at === index ? { ...row, role } : row)));
  }

  return (
    <div className="flex flex-col gap-5 border-t pt-5">
      <div className="flex flex-col gap-2">
        <Label>
          <Trans>Who opens the site</Trans>
        </Label>
        <AccessRow
          access={access}
          linkRole={linkRole}
          passwordOn={false}
          onAccess={onAccess}
          onLinkRole={onLinkRole}
          note={
            access === "link" ? (
              <Trans>Anyone with the link. You can add a password later in Settings.</Trans>
            ) : (
              <Trans>Only you and the people you invite.</Trans>
            )
          }
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="create-invite">
          <Trans>Invite people</Trans>{" "}
          <span className="font-normal text-muted-foreground">
            <Trans>optional</Trans>
          </span>
        </Label>
        {/* One bordered box that holds the tokens and the input, so it reads as a
            single field however many emails it carries. */}
        <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-1.5 py-1 shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
          {rows.map((row, index) => {
            const bad = sameEmail(row.email, ownEmail);
            return (
              <span
                key={row.email}
                className={cn(
                  "inline-flex max-w-full items-center gap-0.5 rounded-md border py-0.5 pl-2 text-sm",
                  bad ? "border-destructive/50 bg-destructive/10 text-destructive" : "bg-muted/60",
                )}
              >
                <span className="truncate">{row.email}</span>
                {!bad && (
                  <RoleMenu
                    label={t`Role for ${row.email}`}
                    value={row.role}
                    onChange={(role) => setRole(index, role)}
                    className="h-6 px-1.5 text-xs text-muted-foreground"
                  />
                )}
                <button
                  type="button"
                  aria-label={t`Remove ${row.email}`}
                  onClick={() => onRows(rows.filter((_, at) => at !== index))}
                  className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </span>
            );
          })}
          {!full && (
            <input
              id="create-invite"
              type="email"
              value={draft}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              aria-label={t`Email to invite`}
              placeholder={rows.length === 0 ? t`Email, then Enter` : ""}
              onChange={(e) => {
                const value = e.target.value;
                if (/[,;]/.test(value)) commit(value);
                else setDraft(value);
              }}
              onKeyDown={(e) => {
                // Enter makes a token here; it must not submit the whole form.
                if (e.key === "Enter" && draft.trim() !== "") {
                  e.preventDefault();
                  commit(draft);
                  return;
                }
                if (e.key === "Backspace" && draft === "" && rows.length > 0) onRows(rows.slice(0, -1));
              }}
              onBlur={() => commit(draft)}
              className="h-7 min-w-40 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
            />
          )}
        </div>
        {own !== undefined ? (
          <span className="flex items-start gap-1.5 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <Trans>{own.email}: that is your own email. The project is yours already; remove it to go on.</Trans>
          </span>
        ) : (
          <p className="text-sm text-muted-foreground">
            {mail ? (
              <Trans>An email with no account here yet gets an invitation; the role starts when they first sign in.</Trans>
            ) : (
              <Trans>For an email with no account here yet, the role starts when they first sign in.</Trans>
            )}
          </p>
        )}
        <FieldError message={error} />
      </div>
    </div>
  );
}
