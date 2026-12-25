"use client";

import { Menu } from "@base-ui/react/menu";
import { Switch } from "@base-ui/react/switch";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, ChevronDown, Eye, Info, Link2, Lock, MessageSquare, UserMinus } from "lucide-react";
import { useId } from "react";

import type { GeneralAccess, LinkRole, MemberRole } from "@/lib/publish/projects-access";

import { cn } from "@/lib/utils";

// The controls the access block and the create form share, so a
// role or "who opens the site" reads the same wherever it is chosen.

/** The role words, one set for every screen: Can edit / Can comment / Can view. */
export function useRoleLabels(): Record<MemberRole, string> {
  const { t } = useLingui();
  return { edit: t`Can edit`, comment: t`Can comment`, view: t`Can view` };
}

/** The values of "Who opens the site": Invited only / Anyone with the link. */
export function useAccessLabels(): Record<GeneralAccess, string> {
  const { t } = useLingui();
  return { invited: t`Invited only`, link: t`Anyone with the link` };
}

/** One line under each role in a role menu, so the owner picks by what it allows. */
function useRoleHints(): Record<MemberRole, string> {
  const { t } = useLingui();
  return {
    edit: t`Edits, publishes, reads leads`,
    comment: t`Leaves and answers remarks`,
    view: t`Only opens the site and versions`,
  };
}

const MEMBER_ROLES: readonly MemberRole[] = ["edit", "comment", "view"];
const LINK_ROLES: readonly LinkRole[] = ["view", "comment"];
const GENERAL_ACCESS: readonly GeneralAccess[] = ["invited", "link"];

const TRIGGER_CLASS =
  "inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50 data-[popup-open]:bg-muted/70 disabled:pointer-events-none disabled:opacity-50";

const POPUP_CLASS =
  "min-w-56 origin-[var(--transform-origin)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md transition-[opacity,scale] duration-150 ease-out-quint data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0";

const ITEM_CLASS =
  "flex cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

/** One option of a choice menu: its label, an optional icon and hint. */
interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
}

/**
 * A quiet button that opens a one-of menu with a tick on the current value — the one
 * control every access choice uses, in the panel as on the site.
 * `extra` renders under a separator in the same menu: the owner's "Remove access".
 */
function ChoiceMenu<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
  align = "start",
  extra,
  className,
}: {
  label: string;
  options: readonly ChoiceOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
  align?: "start" | "end";
  extra?: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  const current = options.find((option) => option.value === value);
  return (
    <Menu.Root>
      <Menu.Trigger aria-label={label} disabled={disabled} className={cn(TRIGGER_CLASS, className)}>
        <span className="truncate">{current?.label}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        {/* Above the sticky app header (z-40), which the popup can overlap. */}
        <Menu.Positioner side="bottom" align={align} sideOffset={4} className="z-50">
          <Menu.Popup className={POPUP_CLASS}>
            <Menu.RadioGroup
              value={value}
              onValueChange={(next: unknown) => {
                const picked = options.find((option) => option.value === next);
                if (picked !== undefined && picked.value !== value) onChange(picked.value);
              }}
            >
              {options.map((option) => (
                <Menu.RadioItem key={option.value} value={option.value} closeOnClick className={ITEM_CLASS}>
                  {option.icon !== undefined && (
                    <span className="flex size-4 shrink-0 items-center text-muted-foreground">{option.icon}</span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>{option.label}</span>
                    {option.hint !== undefined && (
                      <span className="text-xs text-muted-foreground">{option.hint}</span>
                    )}
                  </span>
                  <Menu.RadioItemIndicator className="shrink-0">
                    <Check className="size-4 text-foreground" aria-hidden />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {extra}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/**
 * A member's or an invitation's role. Given `onRemove`, the same menu ends with a red
 * "Remove access" — the owner's row has one control, not a role and a button.
 */
export function RoleMenu({
  label,
  value,
  disabled,
  onChange,
  onRemove,
  className,
}: {
  label: string;
  value: MemberRole;
  disabled?: boolean;
  onChange: (next: MemberRole) => void;
  onRemove?: () => void;
  className?: string;
}): React.JSX.Element {
  const roles = useRoleLabels();
  const hints = useRoleHints();
  const options = MEMBER_ROLES.map((role) => ({ value: role, label: roles[role], hint: hints[role] }));
  const extra =
    onRemove === undefined ? undefined : (
      <>
        <Menu.Separator className="my-1 h-px bg-border" />
        <Menu.Item onClick={onRemove} className={cn(ITEM_CLASS, "text-destructive data-[highlighted]:text-destructive")}>
          <UserMinus className="size-4 shrink-0" aria-hidden />
          <Trans>Remove access</Trans>
        </Menu.Item>
      </>
    );
  return (
    <ChoiceMenu
      label={label}
      options={options}
      value={value}
      disabled={disabled}
      onChange={onChange}
      align="end"
      extra={extra}
      className={className}
    />
  );
}

/**
 * "Who opens the site" as one line, the way shared documents show it: the icon of the
 * current value, the value as a menu and, by link, the role it gives on the right.
 * One sentence under it says what the choice means.
 */
export function AccessRow({
  access,
  linkRole,
  passwordOn,
  disabled,
  onAccess,
  onLinkRole,
  note,
}: {
  access: GeneralAccess;
  linkRole: LinkRole;
  passwordOn: boolean;
  disabled?: boolean;
  // Without handlers the row only reads: a member sees the same line, unchangeable.
  onAccess?: (next: GeneralAccess) => void;
  onLinkRole?: (next: LinkRole) => void;
  // Overrides the meaning line, e.g. on the create form where no password exists yet.
  note?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useLingui();
  const accessLabels = useAccessLabels();
  const roles = useRoleLabels();
  const byLink = access === "link";
  const accessIcons: Record<GeneralAccess, React.ReactNode> = {
    invited: <Lock className="size-4" aria-hidden />,
    link: <Link2 className="size-4" aria-hidden />,
  };
  const roleIcons: Record<LinkRole, React.ReactNode> = {
    view: <Eye className="size-4" aria-hidden />,
    comment: <MessageSquare className="size-4" aria-hidden />,
  };
  const meaning =
    note ??
    (!byLink ? (
      <Trans>Only people on the list open the site, after signing in.</Trans>
    ) : passwordOn ? (
      <Trans>Opened by link and password. People on the list need no password.</Trans>
    ) : (
      <Trans>Anyone with the link opens the site without signing in.</Trans>
    ));
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-md",
            byLink ? "bg-brand/10 text-brand dark:bg-brand-bright/15 dark:text-brand-bright" : "bg-muted text-muted-foreground",
          )}
        >
          {accessIcons[access]}
        </span>
        {onAccess === undefined ? (
          <span className="truncate px-2 text-sm font-medium">{accessLabels[access]}</span>
        ) : (
          <ChoiceMenu
            label={t`Who opens the site`}
            options={GENERAL_ACCESS.map((value) => ({ value, label: accessLabels[value], icon: accessIcons[value] }))}
            value={access}
            disabled={disabled}
            onChange={onAccess}
            className="-ml-1"
          />
        )}
        {byLink && (
          <span className="ml-auto shrink-0">
            {onLinkRole === undefined ? (
              <span className="px-2 text-sm text-muted-foreground">{roles[linkRole]}</span>
            ) : (
              <ChoiceMenu
                label={t`Role by link`}
                options={LINK_ROLES.map((value) => ({ value, label: roles[value], icon: roleIcons[value] }))}
                value={linkRole}
                disabled={disabled}
                onChange={onLinkRole}
                align="end"
                className="text-muted-foreground"
              />
            )}
          </span>
        )}
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>{meaning}</span>
      </p>
    </div>
  );
}

/** A labelled switch with an optional hint under the label — password and indexing. */
export function ToggleRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  // What stands under the row while it is on, e.g. the password value.
  children?: React.ReactNode;
}): React.JSX.Element {
  // Named by id rather than wrapped in a label: a label around the switch forwards
  // the click to its hidden input, and the switch would flip twice.
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-sm">
        <span className="flex min-w-0 flex-1 flex-col">
          <span id={`${id}-label`}>{label}</span>
          {hint !== undefined && (
            <span id={`${id}-hint`} className="text-xs text-muted-foreground">
              {hint}
            </span>
          )}
        </span>
        <Switch.Root
          aria-labelledby={`${id}-label`}
          aria-describedby={hint === undefined ? undefined : `${id}-hint`}
          checked={checked}
          disabled={disabled}
          onCheckedChange={(next) => onChange(next)}
          className="relative h-6 w-10 shrink-0 rounded-full border border-transparent bg-foreground/20 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 data-[checked]:bg-brand data-[disabled]:opacity-60 dark:data-[checked]:bg-brand-bright"
        >
          <Switch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-background shadow-sm transition-transform data-[checked]:translate-x-[1.125rem]" />
        </Switch.Root>
      </div>
      {children}
    </div>
  );
}

/** Read the refusal code off an unvalidated JSON body without asserting its shape. */
export function responseCode(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
  const code: unknown = value.code;
  return typeof code === "string" ? code : undefined;
}

/** A JSON body, or null when the answer carried none. */
export async function readBody(res: Response): Promise<unknown> {
  try {
    const body: unknown = await res.json();
    return body;
  } catch (_e: unknown) {
    return null;
  }
}

/** Send one change to the panel API; the outcome is the status and the refusal code. */
export async function sendChange(
  url: string,
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<{ ok: boolean; code: string | undefined; body: unknown }> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsed = await readBody(res);
  return { ok: res.ok, code: responseCode(parsed), body: parsed };
}
