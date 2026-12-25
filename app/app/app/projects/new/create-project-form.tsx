"use client";

import { panelPath } from "@/lib/panel/path";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { bodyString } from "@/lib/publish/body";
import {
  DEFAULT_GENERAL_ACCESS,
  DEFAULT_LINK_ROLE,
  type GeneralAccess,
  type LinkRole,
} from "@/lib/publish/projects-access";

import { IconPicker } from "@/components/icon-picker";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStartSource } from "@/extensions/new-project-form";
import { MAX_CREATE_EMAILS } from "@/lib/projects/access-limits";
import {
  checkProjectSlug,
  DEFAULT_PROJECT_ICON,
  deriveSlug,
  MAX_NAME_LENGTH,
  type SlugRejection,
} from "@/lib/projects/name";
import { cn } from "@/lib/utils";

import { readBody } from "../access-controls";

import { CreateAccessFields, filledInvites, type InviteRow } from "./create-access-fields";

interface CreateProjectFormProps {
  /** The sites domain, shown after the address; null on an instance of one address. */
  baseDomain: string | null;
  /** What stands before the address on an instance of one address: `<panel host>/s/`. */
  addressPrefix?: string;
  /** What the form was opened to start from (extensions/new-project); null for an empty project. */
  source?: Parameters<typeof useStartSource>[0];
  /** The owner's own email, so the invite field can flag it before sending. */
  ownEmail: string;
}

// Which field a refusal belongs under: the name rules, the address rules and the
// access block fail for different reasons, and the message has to sit on the field it
// is about. Anything unlisted falls to the address, which is where this form's
// refusals have always landed.
const NAME_CODES = new Set(["name_invalid", "name_link", "name_taken"]);
const ICON_CODES = new Set(["icon_invalid"]);
const EMAIL_CODES = new Set(["own_email", "too_many_emails", "emails_invalid", "too_many", "too_many_invited"]);

/**
 * Why the address is unusable, or null when it is fine — and null while there is no
 * address yet, so an empty field is left to the branches that are about emptiness.
 */
function slugRejectionOf(slug: string): SlugRejection | null {
  if (slug === "") return null;
  const check = checkProjectSlug(slug);
  return check.ok ? null : check.reason;
}

/** Name a new project, see the address it gets, and adjust it before creating. */
export function CreateProjectForm({
  baseDomain,
  addressPrefix = "",
  source = null,
  ownEmail,
}: CreateProjectFormProps): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const start = useStartSource(source);
  // A source starts named after itself; the owner can rename it.
  const [name, setName] = useState(start.suggestedName);
  // One emoji shown before the project's name; blank takes the default.
  const [icon, setIcon] = useState(DEFAULT_PROJECT_ICON);
  const [iconError, setIconError] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  // The address follows the name until the owner touches it; from then on it is
  // theirs, and typing more of the name must not overwrite what they chose.
  const [addressEdited, setAddressEdited] = useState(false);
  const [pending, setPending] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);
  // A project nobody said anything about is private.
  const [access, setAccess] = useState<GeneralAccess>(DEFAULT_GENERAL_ACCESS);
  const [linkRole, setLinkRole] = useState<LinkRole>(DEFAULT_LINK_ROLE);
  const [rows, setRows] = useState<InviteRow[]>([]);
  const [emailsError, setEmailsError] = useState<string | null>(null);

  const derived = addressEdited ? address : deriveSlug(name);

  // Map the server's reason code to wording the owner can act on.
  function messageForCode(code: string | undefined): string {
    if (code === "name_taken") return t`You already have a project with that name.`;
    if (code === "name_invalid") return t`Enter a name of up to ${MAX_NAME_LENGTH} characters.`;
    if (code === "name_link") return t`A project name can't contain a web address.`;
    if (code === "taken") return t`That address is taken. Pick another.`;
    if (code === "reserved") return t`That address is reserved. Pick another.`;
    if (code === "double_hyphen") {
      return t`Two hyphens in a row are reserved for version addresses. Use single hyphens.`;
    }
    if (code === "no_address") {
      return t`No address can be built from that name. Type one yourself.`;
    }
    // The limit, not the address: the page shows the limit instead of this form once
    // the projects are used up, so this is the race — two tabs creating the last one —
    // and it must not read as "your address is malformed".
    if (code === "limit") {
      return t`All projects an account may have are in use. Nothing was created.`;
    }
    if (code === "too_many_emails") {
      return t`Name at most ${MAX_CREATE_EMAILS} emails at once. Nothing was created.`;
    }
    if (code === "emails_invalid") return t`Could not read that list of emails.`;
    if (code === "own_email") return t`That is your own email: you own this project. Nothing was created.`;
    if (code === "too_many_invited") {
      return t`Too many people invited today. Try again tomorrow. Nothing was created.`;
    }
    if (code === "too_many") {
      return t`Too many addresses asked about just now. Wait a moment and try again.`;
    }
    // Not something the form can produce — it sends one of the two — so it reads as
    // the plain "try again" rather than as advice about a field.
    if (code === "access_invalid") {
      return t`Could not create the project. Please try again.`;
    }
    return t`Use 1-63 lowercase letters, digits and hyphens (not starting or ending with a hyphen).`;
  }

  async function create(given?: { name: string }): Promise<void> {
    // The automatic keep names a page that names itself nowhere; a person never has to.
    const sentName = given?.name ?? name;
    const sentSlug = given === undefined ? derived : deriveSlug(given.name);
    // The name it was kept under is what the form shows if the keep is refused.
    if (given !== undefined) setName(given.name);
    // Whether this attempt ends with the person leaving this screen. Then the status
    // line of an automatic keep stays until the next screen arrives; handing them the
    // form for that moment would offer to create the project a second time.
    let leaving = false;
    setPending(true);
    setNameError(null);
    setIconError(null);
    setAddressError(null);
    setEmailsError(null);
    start.retrying();
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: sentName,
          slug: sentSlug,
          icon: icon.trim(),
          access,
          ...(access === "link" ? { linkRole } : {}),
          invites: filledInvites(rows),
          ...start.request,
        }),
      });
      const body = await readBody(res);
      const slug = bodyString(body, "slug");
      if (res.ok && slug !== null) {
        // Navigate by the server's canonical address, not the local guess.
        leaving = true;
        router.push(start.destination ?? panelPath(`/projects/${slug}`));
        router.refresh();
        return;
      }
      const code = bodyString(body, "code") ?? undefined;
      const refused = start.refused(code);
      if (refused === "shown") return;
      if (refused === "reload") {
        leaving = true;
        router.refresh();
        return;
      }
      // Nothing was created, whichever refusal this is, and everything else the person
      // typed is still in the form for them to correct just the part that is wrong.
      if (EMAIL_CODES.has(code ?? "")) {
        setEmailsError(messageForCode(code));
        return;
      }
      const message = messageForCode(code);
      if (ICON_CODES.has(code ?? "")) setIconError(t`Use a single emoji.`);
      else if (NAME_CODES.has(code ?? "")) setNameError(message);
      else setAddressError(message);
    } catch (_e: unknown) {
      setAddressError(t`Could not create the project. Please try again.`);
    } finally {
      setPending(false);
      if (!leaving) start.automaticEnded();
    }
  }

  // A source the person already asked to keep creates its project by itself, and only
  // once: coming back to this address, by a reload or the Back button, shows the form.
  // The effect runs once, but `create` is a new function each render: the ref hands it
  // the current one.
  const createRef = useRef(create);
  useEffect(() => {
    createRef.current = create;
  });
  // Development renders run an effect twice; the press is used up by the first run, so
  // the second must not read its absence as "show the form" while the request is out.
  const automaticTried = useRef(false);
  useEffect(() => {
    if (start.automatic === null || automaticTried.current) return;
    automaticTried.current = true;
    const chosen = start.takeAutomatic();
    // The form is the answer whenever the source cannot be kept as it stands; an
    // unusable address (a name with no latin letters) is the form's to sort out.
    const slug = chosen === null ? "" : deriveSlug(chosen);
    if (chosen === null || slug === "" || slugRejectionOf(slug) !== null) {
      start.automaticEnded();
      return;
    }
    void createRef.current({ name: chosen });
    // Once, on arrival: the source does not change while the form is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Three ways the address field can be wrong, and each has to say the right
  // thing: the name yields nothing to derive from, the owner emptied the field
  // themselves, or what they typed is not a usable label. Telling someone who
  // just cleared the field that their NAME has no address is a lie.
  const noAddressFromName = !addressEdited && name.trim() !== "" && derived === "";
  const addressCleared = addressEdited && address.trim() === "";
  const rejection = slugRejectionOf(derived);
  const addressUnusable = rejection !== null;
  // Each rejection says the thing the owner can act on. The alphabet line is the
  // answer for most of them, but not for a double hyphen: there every character typed
  // IS allowed, and only the pair of them is not.
  const rejectionHints: Record<SlugRejection, string> = {
    invalid: t`Use lowercase latin letters, digits and hyphens, 1-63 characters.`,
    reserved: messageForCode("reserved"),
    double_hyphen: messageForCode("double_hyphen"),
  };
  const addressHint = rejection
    ? rejectionHints[rejection]
    : noAddressFromName
      ? messageForCode("no_address")
      : addressCleared
        ? t`Enter an address.`
        : t`Lowercase latin letters, digits and hyphens.`;
  // The hint line doubles as the rule and as the complaint, so a bad address
  // recolours one line instead of pushing a second one in under the field.
  const addressWrong = addressUnusable || noAddressFromName || addressCleared;

  if (start.automatic !== null) return <>{start.automatic}</>;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      {start.line}

      {/* One wrapper without a gap: a collapsed error is a zero-height child, and
          the form's own gap-4 would reserve 16px under the field for it forever.
          The message carries its spacing inside its clipper instead. */}
      <div className="flex flex-col">
        <div className="flex flex-col gap-2">
          <Label htmlFor="name">
            <Trans>Project name</Trans>
          </Label>
          {/* The icon is chosen in the same row as the name, not typed into a field of its own. */}
          <div className="flex items-center gap-2">
            <IconPicker value={icon} onChange={setIcon} />
            <Input
              id="name"
              value={name}
              autoFocus
              autoComplete="off"
              maxLength={MAX_NAME_LENGTH}
              onChange={(e) => setName(e.target.value)}
              placeholder={t`Maria's Bakery`}
            />
          </div>
        </div>
        <FieldError message={iconError ?? nameError} className="pt-4" />
      </div>

      <div className="flex flex-col">
        <div className="flex flex-col gap-2">
          <Label htmlFor="address">
            <Trans>Project address</Trans>
          </Label>
          {/* One control, not a field plus a caption: the address IS
              "<label>.<base domain>", so the whole string lives in one frame and
              the owner reads their future site in a single line. The border and
              the focus ring move to the wrapper (focus-within) and the input
              gives them up, which is why it overrides them away. */}
          <div
            className={cn(
              "flex h-9 w-full items-center rounded-md border border-input bg-transparent shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
              addressWrong && "border-destructive focus-within:ring-destructive/20",
            )}
          >
            {/* An instance of one address puts the panel's own path in front instead. */}
            {baseDomain === null && (
              <span className="max-w-[45%] shrink-0 truncate pl-2.5 font-mono text-sm text-muted-foreground">
                {addressPrefix}
              </span>
            )}
            <Input
              id="address"
              value={derived}
              autoComplete="off"
              spellCheck={false}
              // iOS capitalises and autocorrects the first word by default, and an
              // uppercase letter is not a legal address, so the field has to opt out.
              autoCapitalize="none"
              autoCorrect="off"
              aria-invalid={addressWrong ? true : undefined}
              aria-describedby="address-hint"
              className="h-8 min-w-0 flex-1 border-0 bg-transparent font-mono shadow-none focus-visible:border-0 focus-visible:ring-0 aria-invalid:border-0 aria-invalid:ring-0"
              onChange={(e) => {
                setAddressEdited(true);
                setAddress(e.target.value);
              }}
              placeholder="maria-bakery"
            />
            {/* Not editable, so not an input: the domain reads as the fixed tail of
                the address the owner is typing into. Truncates rather than pushing
                the editable part off the row on a narrow screen. */}
            {baseDomain !== null && (
              <span className="max-w-[45%] shrink-0 truncate pr-2.5 font-mono text-sm text-muted-foreground">
                .{baseDomain}
              </span>
            )}
          </div>
          {/* One line that is both the rule and the complaint: recolouring it
              keeps the button still, where a second message would shove it down. */}
          <p
            id="address-hint"
            className={cn(
              "text-sm transition-colors duration-150",
              addressWrong ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {addressHint}
          </p>
        </div>
        <FieldError message={addressError} className="pt-4" />
      </div>

      {/* Access, under the two identities and divided off from them: the name and the
          address are what the site IS, this is who gets to see it. All optional — the
          defaults are a private project and nobody else on it. */}
      <CreateAccessFields
        access={access}
        onAccess={setAccess}
        linkRole={linkRole}
        onLinkRole={setLinkRole}
        rows={rows}
        onRows={(next) => {
          // The server's refusal was about the emails as they were; any change answers it.
          setRows(next);
          setEmailsError(null);
        }}
        ownEmail={ownEmail}
        error={emailsError}
      />

      {/* Held back while the address cannot work: the rule is already spelled out
          in red right above, so a round trip to hear the same thing is wasted. */}
      <Button
        type="submit"
        disabled={
          pending ||
          name.trim().length === 0 ||
          addressWrong ||
          start.blocks
        }
      >
        <Trans>Create file</Trans>
      </Button>
    </form>
  );
}
