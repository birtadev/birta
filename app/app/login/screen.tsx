import { panelPath } from "@/lib/panel/path";
import { AuthSurface } from "@/components/auth-surface";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { accounts } from "@/extensions/accounts";
import { ownProvider } from "@/extensions/own-provider";
import { signInEntry } from "@/extensions/sign-in";
import { ForgetSiteView } from "@/components/forget-site-view";
import { awaitsFirstAdmin } from "@/lib/account/first-launch";
import { getRequestSession } from "@/lib/auth-request";
import { LAST_SIGN_IN_COOKIE, lastSignInFromCookieValue } from "@/lib/auth-last-sign-in";
import { offeredSignInFailure } from "@/lib/auth-sign-in-error";
import { ownProviderOffered } from "@/lib/auth-own-provider";
import {
  getGitHubSignInConfig,
  getGoogleSignInConfig,
  getOwnProviderConfig,
  mailEnabled,
} from "@/lib/config";
import { appLocale } from "@/lib/locale/request";
import { chatClient } from "@/lib/mcp/chat-client";
import { MCP_AUTHORIZE_PATH, oauthResumeQuery } from "@/lib/mcp/oauth-resume";
import { siteReturnTo } from "@/lib/review/gate";

import { FirstLaunchForm } from "./first-launch-form";
import { LoginForm, type SignInStep } from "./login-form";

/**
 * The sign-in screen itself, shared by the addresses that open it. Both
 * are the same screen with the same destinations — they differ only in which step
 * the owner lands on, so everything else is decided once, here.
 */
export async function SignInScreen({
  searchParams,
  initialStep = "email",
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  initialStep?: SignInStep;
}): Promise<React.JSX.Element> {
  // headers() must come first: it marks the route dynamic, so the build never
  // reaches the env-validating auth setup (next build runs env-less).
  await headers();
  const session = await getRequestSession();
  if (await awaitsFirstAdmin()) {
    return (
      <AuthSurface>
        <FirstLaunchForm />
      </AuthSurface>
    );
  }
  const params = await searchParams;
  const oauthQuery = oauthResumeQuery(params);
  const googleEnabled = getGoogleSignInConfig() !== null;
  const githubEnabled = getGitHubSignInConfig() !== null;
  // Everything below treats the stack's own provider as absent wherever it is not offered.
  const ownConfig = getOwnProviderConfig();
  const ownProviderName = ownProviderOffered(ownConfig, await appLocale()) ? ownConfig.name : null;
  const enabled = { google: googleEnabled, github: githubEnabled, [ownProvider.id]: ownProviderName !== null };
  const signInFailure = offeredSignInFailure(params, enabled);
  // A site address bounced the reader here to be identified; the gate
  // it returns to is a redirect endpoint, not a page, so the form has to leave with
  // a full navigation rather than a router push.
  const cookieJar = await cookies();
  const siteTarget = oauthQuery === null ? siteReturnTo(params.returnTo) : null;
  const entry = signInEntry({
    params,
    oauth: oauthQuery !== null,
    siteTarget,
    failed: signInFailure !== null,
    cookie: (name) => cookieJar.get(name)?.value,
  });
  const openingSite = siteTarget !== null && !entry.overridesSite;
  const returnTo = openingSite ? siteTarget : entry.returnTo;
  // Already signed in while a chat asks for access: resume the authorize flow
  // straight away; it stops at the consent screen when this chat is new to the owner.
  if (session && oauthQuery !== null)
    redirect(`${MCP_AUTHORIZE_PATH}?${oauthQuery}`);
  if (session) redirect(returnTo ?? panelPath());

  // The badge goes only on a button that is on the screen.
  const remembered = lastSignInFromCookieValue(cookieJar.get(LAST_SIGN_IN_COOKIE)?.value);
  const lastUsed = remembered !== null && enabled[remembered] ? remembered : null;
  // Which chat is connecting, so the screen can show it rather than describe it.
  const chatId = oauthQuery === null ? null : new URLSearchParams(oauthQuery).get("client_id");
  const chat = chatId === null ? null : await chatClient(chatId);

  return (
    <AuthSurface>
      {/* Nobody signed in reaches this page (the redirect above), so this is where
          the browser forgets how it was listing sites. */}
      <ForgetSiteView />
      <LoginForm
        initialStep={initialStep}
        oauthQuery={oauthQuery}
        chat={chat}
        returnTo={returnTo}
        openingSite={openingSite}
        leavesPanel={entry.leavesPanel}
        note={entry.note}
        extras={entry.form}
        googleEnabled={googleEnabled}
        githubEnabled={githubEnabled}
        ownProviderName={ownProviderName}
        signInFailure={signInFailure}
        lastUsed={lastUsed}
        mailEnabled={mailEnabled()}
        // Sign-up is offered only where some way in can make an account: the code by mail
        // or an outside provider.
        registrationOpen={
          accounts.selfSignUp &&
          (mailEnabled() || googleEnabled || githubEnabled || ownProviderName !== null)
        }
      />
    </AuthSurface>
  );
}
