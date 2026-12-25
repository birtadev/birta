"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { Input } from "@/components/ui/input";
import { looksLikeEmail } from "@/lib/admin/email-shape";
import { handOverInvite, handOverPassword } from "@/lib/admin/fresh-password";
import { ADMIN_API, adminPersonPath } from "@/lib/admin/paths";

import { adminFetch, existingUserId, refusalCode } from "./admin-fetch";
import { AdminDialog } from "./confirm-dialog";

/** "Create account" above the People list and its form. */
export function CreateAccountButton(): React.JSX.Element {
  const router = useRouter();
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [withPassword, setWithPassword] = useState(false);
  const [emailError, setEmailError] = useState(false);
  const [existing, setExisting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  /** Check the form, create the account and open its record. */
  async function submit(): Promise<void> {
    setEmailError(!looksLikeEmail(email));
    setExisting(null);
    setError(null);
    if (!looksLikeEmail(email)) return;
    setPending(true);
    try {
      const res = await adminFetch(`${ADMIN_API}/users`, "POST", { email, generatePassword: withPassword });
      if (res.status === 201) {
        const body: unknown = await res.json();
        if (typeof body === "object" && body !== null && "userId" in body && typeof body.userId === "string") {
          const password = "password" in body && typeof body.password === "string" ? body.password : null;
          if (password !== null) handOverPassword(body.userId, password);
          // The invite link opens on the record first, the password after it.
          const invite = "invite" in body ? body.invite : null;
          if (
            typeof invite === "object" &&
            invite !== null &&
            "url" in invite &&
            typeof invite.url === "string" &&
            "mailed" in invite &&
            typeof invite.mailed === "boolean" &&
            "mailEnabled" in invite &&
            typeof invite.mailEnabled === "boolean"
          ) {
            handOverInvite(body.userId, { url: invite.url, mailed: invite.mailed, mailEnabled: invite.mailEnabled });
          }
          router.push(adminPersonPath(body.userId));
          return;
        }
      }
      if (res.status === 409) {
        setExisting(await existingUserId(res));
        return;
      }
      const code = res.status === 400 ? await refusalCode(res) : null;
      if (code === "bad_email") setEmailError(true);
      else setError(t`Could not create the account. Please try again.`);
    } catch (_e: unknown) {
      setError(t`Could not create the account. Please try again.`);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Trans>Create account</Trans>
      </Button>
      <AdminDialog open={open} onOpenChange={setOpen} title={<Trans>Create account</Trans>}>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col">
            <Input type="email" aria-label={t`Email`} placeholder={t`Email`} value={email} onChange={(e) => setEmail(e.target.value)} />
            <FieldError message={emailError ? t`Enter an email.` : null} className="pt-2" />
            {existing !== null ? (
              <p className="pt-2 text-sm text-destructive">
                <Trans>
                  An{" "}
                  <Link href={adminPersonPath(existing)} className="underline underline-offset-4">
                    account
                  </Link>{" "}
                  with this email already exists.
                </Trans>
              </p>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withPassword} onChange={(e) => setWithPassword(e.target.checked)} />
            <Trans>Generate a password</Trans>
          </label>
          <FieldError message={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={pending}>
              <Trans>Create account</Trans>
            </Button>
          </div>
        </form>
      </AdminDialog>
    </>
  );
}
