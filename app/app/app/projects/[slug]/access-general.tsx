"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  PASSWORD_MIN_LENGTH,
  type GeneralAccess,
  type LinkRole,
} from "@/lib/publish/projects-access";

import { Button } from "@/components/ui/button";
import { CopyIcon } from "@/components/ui/copy-icon";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";

import { useCopyLink } from "../../files/copy-link";
import { AccessRow, sendChange, ToggleRow } from "../access-controls";

// Who opens the project beyond its members: "who opens the site", the
// role by link, the password and indexing. The owner changes them here; everyone else
// reads them.

/** The project-wide settings as the block receives them. */
export interface GeneralSettings {
  access: GeneralAccess;
  linkRole: LinkRole;
  indexing: boolean;
  passwordOn: boolean;
  password: string | null;
}

/** The same line a member reads, unchangeable, with whether a password guards it. */
export function GeneralSummary({ settings }: { settings: GeneralSettings }): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3">
      <AccessRow access={settings.access} linkRole={settings.linkRole} passwordOn={settings.passwordOn} />
      <p className="text-xs text-muted-foreground">
        <Trans>Access is managed by the project&apos;s owner.</Trans>
      </p>
    </div>
  );
}

/**
 * The owner's controls. Each change is saved on the pick, with no Save button: every
 * one of them is reversible in the same place. The password is the exception —
 * a value has to be typed — so it alone has a field and a button.
 */
export function GeneralForm({
  projectSlug,
  settings,
}: {
  projectSlug: string;
  settings: GeneralSettings;
}): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/projects/${encodeURIComponent(projectSlug)}`;

  /** Save one field of the setting; the refreshed page brings the rest along. */
  async function save(change: { access?: GeneralAccess; linkRole?: LinkRole; indexing?: boolean }): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(`${base}/visibility`, "PUT", change);
      if (sent.ok) {
        router.refresh();
        return;
      }
      setError(t`Could not change this. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not change this. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  const byLink = settings.access === "link";
  // Indexing is in force only when anyone with the link opens the site without a
  // password; otherwise the switch stays put and says why it does nothing.
  const indexHint = !byLink ? (
    <Trans>Not available while only invited people can open the site.</Trans>
  ) : settings.passwordOn ? (
    <Trans>Not available with a password.</Trans>
  ) : (
    <Trans>The site can show up in search.</Trans>
  );

  return (
    <div className="flex flex-col gap-4">
      <AccessRow
        access={settings.access}
        linkRole={settings.linkRole}
        passwordOn={settings.passwordOn}
        disabled={pending}
        onAccess={(next) => void save({ access: next })}
        onLinkRole={(next) => void save({ linkRole: next })}
      />
      {/* The password lives inside "anyone with the link", so it is drawn
          nested under that value rather than as a peer of indexing. */}
      {byLink && (
        <div className="border-l-2 pl-4">
          <PasswordControl base={base} settings={settings} />
        </div>
      )}
      <ToggleRow
        label={<Trans>Search engine indexing</Trans>}
        hint={indexHint}
        checked={settings.indexing}
        disabled={pending || !byLink || settings.passwordOn}
        onChange={(next) => void save({ indexing: next })}
      />
      <FieldError message={error} />
    </div>
  );
}

/**
 * The password switch and its value. Turning it on asks for the value first — an
 * "on" with nothing to type would close the site to everyone. Turning it back on
 * offers the previous value, which the owner saves as is or changes.
 */
function PasswordControl({ base, settings }: { base: string; settings: GeneralSettings }): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(settings.password ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = settings.password ?? "";
  const { state: copyState, copy } = useCopyLink(shown);

  async function put(body: { on: false } | { on: true; password: string }): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const sent = await sendChange(`${base}/password`, "PUT", body);
      if (sent.ok) {
        setEditing(false);
        router.refresh();
        return;
      }
      setError(
        sent.code === "too_short"
          ? t`The password needs at least ${PASSWORD_MIN_LENGTH} characters.`
          : t`Could not change the password. Please try again.`,
      );
    } catch (_e: unknown) {
      setError(t`Could not change the password. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  /** On asks for the value first; off from an unsaved "on" just closes the field. */
  function toggle(next: boolean): void {
    if (next) {
      setValue(settings.password ?? "");
      setEditing(true);
      return;
    }
    if (editing && !settings.passwordOn) {
      setEditing(false);
      return;
    }
    void put({ on: false });
  }

  return (
    <ToggleRow
      label={<Trans>Password</Trans>}
      checked={settings.passwordOn || editing}
      disabled={pending}
      onChange={toggle}
    >
      {settings.passwordOn && !editing && (
        <span className="flex items-center gap-1 self-start rounded-md border bg-muted/40 py-0.5 pr-0.5 pl-2.5 text-sm">
          <span className="font-mono">{shown}</span>
          <Button variant="ghost" size="icon-sm" aria-label={t`Copy the password`} onClick={() => void copy()}>
            <CopyIcon copied={copyState === "copied"} />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={t`Change the password`} onClick={() => setEditing(true)}>
            <Pencil className="size-4" aria-hidden />
          </Button>
        </span>
      )}
      {editing && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void put({ on: true, password: value });
          }}
        >
          <Input
            type="text"
            value={value}
            autoComplete="off"
            spellCheck={false}
            aria-label={t`Password for the project`}
            onChange={(e) => setValue(e.target.value)}
            className="w-48"
          />
          <Button type="submit" size="sm" disabled={pending || value.length === 0}>
            <Trans>Save</Trans>
          </Button>
        </form>
      )}
      <FieldError message={error} />
    </ToggleRow>
  );
}
