import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { emailOTP, genericOAuth, jwt } from "better-auth/plugins";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";

import { accounts } from "@/extensions/accounts";
import { githubProvider } from "@/lib/auth-github";
import { inviteLinkPlugin } from "@/lib/auth-invite";
import { socialProviderOf } from "@/lib/auth-providers";
import { ownProviderEntry } from "@/lib/auth-own-provider";
import {
  LAST_SIGN_IN_COOKIE,
  LAST_SIGN_IN_COOKIE_ATTRIBUTES,
  LAST_SIGN_IN_COOKIE_EXPIRY,
  lastSignInFromCookies,
} from "@/lib/auth-last-sign-in";
import { createPasswordAttempts } from "@/lib/auth-password-attempts";
import { authRateLimitStorage } from "@/lib/auth-rate-limit-storage";
import {
  CLOSED_PASSWORD_PATHS,
  CLOSED_PLUGIN_OAUTH_PATHS,
  mayCreateAccount,
  OTP_SEND_PATH,
  OTP_SIGN_IN_PATH,
  PASSWORD_SIGN_IN_PATH,
  SOCIAL_CALLBACK_PATH,
  SOCIAL_SIGN_IN_PATH,
  signInMethodOf,
} from "@/lib/auth-routes";
import { SIGN_IN_ERROR_FALLBACK_URL } from "@/lib/auth-sign-in-error";
import {
  getAuthConfig,
  getGitHubSignInConfig,
  getGoogleSignInConfig,
  getLogConfig,
  getOwnProviderConfig,
  mailEnabled,
} from "@/lib/config";
import { getDb } from "@/lib/db";
import { createSlidingWindow } from "@/lib/rate-limit";
import * as schema from "@/lib/db/schema";
import { sendOtpEmail } from "@/lib/email";
import { mcpEndpointUrl } from "@/lib/mcp/endpoint";
import { pickBrowserLocale } from "@/lib/locale/negotiate";
import { redeemInvites } from "@/lib/projects/invites";
import { logger, maskEmail } from "@/lib/logger";
import { CONSENT_PAGE } from "@/lib/mcp/consent";
import { completeOAuthRequest, metadataDocumentScopes } from "@/lib/mcp/authorize-defaults";
import { refuseOwnHostRedirect } from "@/lib/mcp/redirect-guard";
import { captureAccountSignedIn, captureAccountSignedUp } from "@/lib/product-events/events";

// User-facing message when the code could not be delivered; the login form maps
// any non-429 send error to its "please try again" copy, so this reaches the owner.
const OTP_DELIVERY_FAILED_MESSAGE = "We could not send the code. Please try again.";

/**
 * The email from an OTP request body, or null if absent/malformed. Both OTP bodies
 * carry one: the send endpoint's is the address to deliver to, the sign-in
 * endpoint's is the address the confirmed code belongs to. Lowercased because that
 * is how the account row spells it, and the two must not disagree.
 */
function emailFromBody(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("email" in body)) return null;
  const email: unknown = body.email;
  return typeof email === "string" ? email.toLowerCase() : null;
}

/** How long a chat's access token lasts; it renews with its refresh token. */
const MCP_ACCESS_TOKEN_TTL_SECONDS = 60 * 60;

// Plugins kept as a tuple type so betterAuth() can infer the plugin API
// nextCookies must stay last so cookies set by server actions are forwarded.
type AppAuthOptions = BetterAuthOptions & {
  plugins: [
    ReturnType<typeof emailOTP>,
    ReturnType<typeof genericOAuth>,
    ReturnType<typeof jwt>,
    ReturnType<typeof mcp>,
    ReturnType<typeof cimd>,
    ReturnType<typeof inviteLinkPlugin>,
    ReturnType<typeof nextCookies>,
  ];
};

/**
 * Per-address send throttle. The built-in rate limiter keys on the client IP, and one
 * sender can come from many addresses, so it alone cannot enforce the per-email
 * resend rule: a victim's mailbox is what this one protects.
 */
function buildOtpResendGuard(windowSeconds: number, max: number): (email: string) => Promise<void> {
  const sends = createSlidingWindow("otp-send-email");
  return async (email: string) => {
    if (await sends.allow(email.toLowerCase(), windowSeconds, max)) return;
    throw new APIError("TOO_MANY_REQUESTS", {
      message: "Too many requests. Please try again later.",
    });
  };
}

/**
 * Bridge from a failed delivery to a visible error. Better Auth awaits the send
 * callback but swallows a thrown error (the endpoint still returns 200), so a
 * failed send would otherwise leave the owner waiting for a code that never
 * arrives. The callback marks the failure here and the after-hook
 * (buildOtpDeliveryGuard) consumes it to override the response.
 *
 * Keyed by the request object itself — the send callback and the after-hook
 * receive the same `ctx.request` — so two concurrent sends (even to the same
 * address) can't consume each other's mark. A WeakSet means a mark is GC'd with
 * its request; no TTL or sweep needed.
 */
const failedSendRequests = new WeakSet<Request>();

/** Mark that code delivery for this request failed. */
function recordSendFailure(request: Request): void {
  failedSendRequests.add(request);
}

/** True once if delivery for this request failed; clears the mark. */
function consumeSendFailure(request: Request): boolean {
  if (!failedSendRequests.has(request)) return false;
  failedSendRequests.delete(request);
  return true;
}

/**
 * Everything that has to happen before an auth endpoint runs, in one middleware
 * because Better Auth takes exactly one: the chat callbacks on our own hosts, the closed
 * password doors, the per-address send throttle and the per-address password-attempt gate.
 *
 * It sits after the IP rate limiter and the origin check, so a refused send never
 * touches the stored verification value.
 */
function buildBeforeHook(
  cfg: ReturnType<typeof getAuthConfig>,
  attempts: ReturnType<typeof createPasswordAttempts>,
  withMail: boolean,
): ReturnType<typeof createAuthMiddleware> {
  const guardResend = buildOtpResendGuard(
    cfg.AUTH_OTP_RESEND_WINDOW_SECONDS,
    cfg.AUTH_OTP_RESEND_MAX,
  );
  return createAuthMiddleware(async (ctx) => {
    refuseOwnHostRedirect(ctx.path, ctx.body, ctx.query);
    // A chat's request without a resource or offline_access is completed (authorize-defaults).
    const completed = await completeOAuthRequest(ctx.path, ctx.method, ctx.query, ctx.body, async (clientId) => {
      const client = await ctx.context.adapter.findOne<{ scopes: string[] | null }>({
        model: "oauthClient",
        where: [{ field: "clientId", value: clientId }],
      });
      return client === null ? metadataDocumentScopes(clientId) : client.scopes;
    });
    if (completed !== null) return { context: completed };
    // A stack without mail has no code to send: the door is not there at all.
    const closedForNoMail = !withMail && ctx.path === OTP_SEND_PATH;
    if (CLOSED_PASSWORD_PATHS.has(ctx.path) || CLOSED_PLUGIN_OAUTH_PATHS.has(ctx.path) || closedForNoMail) {
      // Not "forbidden": the product has no such door at all, and saying so is both
      // the honest answer and the one that tells a prober nothing.
      throw new APIError("NOT_FOUND", { message: "Not found." });
    }
    // Malformed bodies are rejected by each endpoint's schema validation.
    const email = emailFromBody(ctx.body);
    if (email === null) return;
    if (ctx.path === OTP_SEND_PATH) {
      await guardResend(email);
      return;
    }
    if (ctx.path === PASSWORD_SIGN_IN_PATH) {
      const retryAfter = await attempts.retryAfterSeconds(
        email,
        cfg.AUTH_OTP_RESEND_WINDOW_SECONDS,
        cfg.AUTH_OTP_ALLOWED_ATTEMPTS,
      );
      if (retryAfter > 0) {
        // The seconds travel twice: in the header the built-in limiter uses, so the
        // form reads both refusals the same way, and in the body, because that is the
        // one the client is guaranteed to see whatever the response headers become.
        throw new APIError(
          "TOO_MANY_REQUESTS",
          { message: "Too many requests. Please try again later.", retryAfter },
          { "X-Retry-After": String(retryAfter) },
        );
      }
    }
  });
}

/**
 * Whether the endpoint ended because the pair did not match, as opposed to any of the
 * other ways it can end. Better Auth answers all three misses — no such address, an
 * account without a password, a wrong password — with this one code, which is exactly
 * the sameness the screen shows the owner.
 */
function isWrongPassword(returned: unknown): boolean {
  if (!(returned instanceof APIError)) return false;
  const body: unknown = returned.body;
  if (typeof body !== "object" || body === null || !("code" in body)) return false;
  return body.code === "INVALID_EMAIL_OR_PASSWORD";
}

/**
 * Everything that has to happen after an auth endpoint ran, again in one middleware.
 *
 * Better Auth runs after-hooks even when the endpoint threw, with the thrown
 * `APIError` sitting in `ctx.context.returned` — which is what lets a wrong password
 * be counted here rather than inside the endpoint.
 *
 * The delivery branch relies on Better Auth awaiting the send callback before the
 * after-hook runs, which it does only while no `advanced.backgroundTasks.handler` is
 * configured. If one is ever added, the send becomes fire-and-forget and the
 * after-hook would run before delivery completes — breaking the guarantee.
 */
function buildAfterHook(
  cfg: ReturnType<typeof getAuthConfig>,
  attempts: ReturnType<typeof createPasswordAttempts>,
): ReturnType<typeof createAuthMiddleware> {
  return createAuthMiddleware(async (ctx) => {
    const method = signInMethodOf(ctx);
    const cookieHeader = ctx.request?.headers.get("cookie") ?? null;
    const provider = socialProviderOf(method);
    // `newSession` is what every way in sets when it succeeds, so a wrong code or a
    // refusal never counts as a completed sign-in.
    if (method !== null && ctx.context.newSession !== null) {
      accounts.completed({
        userId: ctx.context.newSession.user.id,
        returnedFrom: ctx.path === SOCIAL_CALLBACK_PATH ? provider : null,
        cookieHeader,
        // Secure exactly when Better Auth's own cookies are: behind a TLS-terminating
        // proxy the request URL may read http even on an https stack.
        secure: ctx.context.authCookies.sessionToken.attributes.secure === true,
        setCookie: (name, value, options) => {
          ctx.setCookie(name, value, options);
        },
      });
    }
    // The badge on the sign-in screen: a completed sign-in through a
    // provider names it, a completed code or password sign-in takes the
    // badge away. Only on completion — a refusal never reaches `newSession`.
    if (method !== null && ctx.context.newSession !== null) {
      if (provider !== null) {
        // Secure exactly when Better Auth's own cookies are, i.e. on an https stack.
        ctx.setCookie(LAST_SIGN_IN_COOKIE, provider, {
          ...LAST_SIGN_IN_COOKIE_ATTRIBUTES,
          secure: ctx.context.authCookies.sessionToken.attributes.secure === true,
        });
      } else if (lastSignInFromCookies(cookieHeader) !== null) {
        ctx.setCookie(LAST_SIGN_IN_COOKIE, "", LAST_SIGN_IN_COOKIE_EXPIRY);
      }
    }
    if (ctx.path === OTP_SEND_PATH) {
      if (!ctx.request || !consumeSendFailure(ctx.request)) return;
      throw new APIError("INTERNAL_SERVER_ERROR", { message: OTP_DELIVERY_FAILED_MESSAGE });
    }
    if (ctx.path === PASSWORD_SIGN_IN_PATH) {
      const email = emailFromBody(ctx.body);
      if (email === null) return;
      // What is counted is wrong pairs IN A ROW, so a sign-in that worked wipes the
      // streak. Only a wrong pair counts, and nothing else does: after-hooks run on
      // every ending of the endpoint, so a request refused for its origin or rejected
      // by the body schema arrives here too — and counting those would let anyone
      // spend a known address's budget without ever guessing at a password. The other
      // direction matters as much: a right pair that failed on something internal is
      // not a wrong pair, so it neither counts nor clears.
      const returned: unknown = ctx.context.returned;
      if (isWrongPassword(returned)) {
        await attempts.record(email, cfg.AUTH_OTP_RESEND_WINDOW_SECONDS);
        return;
      }
      if (returned instanceof Error) return;
      await attempts.clear(email);
    }
  });
}

/**
 * Accounts created while a sign-in was being confirmed, whichever way in confirmed
 * it, so the session that follows in the same request is not counted as a sign-in on
 * top of the registration (a registration happens once per account).
 *
 * The two events are decided in the database hooks rather than in an after-hook,
 * because Better Auth runs those hooks *after* the endpoint's after-hook: by the
 * time an after-hook could look, nothing has been marked yet. What the hooks can
 * rely on is their order — an account row is always inserted before its session.
 *
 * Keyed by the request, like the delivery mark above and for the same reasons: two
 * concurrent sign-ins cannot read each other's, and a mark is collected with its
 * request.
 */
const registeredRequests = new WeakSet<Request>();

/** Options shared by the app instance and tests, which swap in a memory database. */
export function buildAuthOptions(
  database: BetterAuthOptions["database"],
): AppAuthOptions {
  const cfg = getAuthConfig();
  // Validate mail config when the auth instance is built (first auth request), not
  // lazily on a user's first send — a malformed SMTP_URL or sender fails fast and loud
  // rather than looking healthy until someone tries to sign in.
  // Whether the stack has mail at all is its own choice: without it, sign-in by email
  // takes a password and the code door is closed.
  const withMail = mailEnabled();
  // Not an error — a stack may run without mail — but a production stack whose SMTP_URL
  // secret went missing must not look the same as one that chose this.
  if (!withMail) logger.warn("mail.off", { reason: "SMTP_URL is empty; no emails are sent" });
  accounts.checkConfig();
  // Whether Google is a way in here is a property of the stack, like real delivery:
  // no client, no provider, and the sign-in screen shows neither button nor divider.
  const google = getGoogleSignInConfig();
  // GitHub by the same rule, switched on its own.
  const github = getGitHubSignInConfig();
  // And the stack's own provider, which it describes by its endpoints.
  const own = getOwnProviderConfig();
  const passwordAttempts = createPasswordAttempts();
  return {
    baseURL: cfg.BETTER_AUTH_URL,
    secret: cfg.BETTER_AUTH_SECRET,
    // POSTs from origins outside this list are rejected (CSRF protection);
    // the base URL is trusted implicitly.
    trustedOrigins: cfg.AUTH_TRUSTED_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter((origin) => origin !== ""),
    advanced: {
      // Better Auth silently skips the origin check under NODE_ENV=test;
      // force it on so tests exercise what the deployed container does.
      disableOriginCheck: false,
      // Its default is the FIRST X-Forwarded-For value, which the client writes: a
      // rotating header would get a fresh IP budget per request.
      ipAddress: { ipAddressHeaders: [cfg.AUTH_CLIENT_IP_HEADER] },
    },
    // See SIGN_IN_ERROR_FALLBACK_URL: the sign-in screen, not the library's own bare
    // error page, is where a request that failed with no return address belongs. It
    // is read for the generic error page too, which is why it names no way in.
    onAPIError: { errorURL: SIGN_IN_ERROR_FALLBACK_URL },
    // Better Auth writes to the console on its own, and a refused password sign-in is
    // one of the lines it writes — carrying the address that was tried. That address
    // is whatever an unauthenticated caller posted, so it does not belong in the log
    // stream as free text. Its own message is kept, its arguments dropped,
    // and the level is the stack's to choose like every other line the service writes.
    logger: {
      disabled: false,
      // Its own default is "warn", and it decides what to publish before calling the
      // handler below — so without this the stack's log level would not reach it.
      level: getLogConfig().LOG_LEVEL,
      log: (level: string, message: string, ...args: unknown[]): void => {
        // Only the library's own words travel. A plain object argument is where it
        // puts the address that was tried, and on an unauthenticated endpoint that
        // address is whatever the caller posted. A thrown error's message
        // is the library's own, and it is kept because some lines have nothing else:
        // a failed token exchange is logged with an empty message and the error.
        const thrown = args.find((arg): arg is Error => arg instanceof Error);
        const said = [message, thrown?.message].filter((part) => part !== undefined && part !== "");
        const line = `auth.better_auth: ${said.length > 0 ? said.join(": ") : "unspecified"}`;
        if (level === "error") logger.error(line);
        else if (level === "warn") logger.warn(line);
        else if (level === "debug") logger.debug(line);
        else logger.info(line);
      },
    },
    database,
    user: {
      additionalFields: {
        // Language of everything addressed to this owner. `input: false`:
        // it is written from the browser at sign-in, never accepted from a client.
        locale: { type: "string", required: false, input: false },
      },
    },
    session: {
      expiresIn: cfg.AUTH_SESSION_TTL_SECONDS,
      updateAge: cfg.AUTH_SESSION_UPDATE_AGE_SECONDS,
    },
    // A password is an issued way in, not a product feature. Sign-up is off
    // (accounts are only ever born from a confirmed code or a provider sign-in) and no
    // reset sender is configured; the paths that would still be reachable are closed
    // in the before-hook.
    emailAndPassword: { enabled: true, disableSignUp: true },
    socialProviders: {
      ...(google ? { google: { clientId: google.clientId, clientSecret: google.clientSecret } } : {}),
      ...(github ? { github: githubProvider(github) } : {}),
    },
    account: {
      accountLinking: {
        // An address identifies an account, so a provider sign-in on the
        // address of an existing account lands in that account rather than making a
        // second one. Better Auth links implicitly when both sides are verified —
        // codes create accounts with a verified address, and each provider says whether
        // its own is verified. No provider is trusted here: that is exactly
        // what turns "the provider did not hand over a verified address" into a refusal
        // instead of a silent link.
        enabled: true,
        trustedProviders: [],
      },
    },
    hooks: {
      before: buildBeforeHook(cfg, passwordAttempts, withMail),
      after: buildAfterHook(cfg, passwordAttempts),
    },
    databaseHooks: {
      user: {
        create: {
          // See mayCreateAccount: an address a provider has not verified opens nothing.
          before: async (creating, ctx) => {
            // Closed registration: only an admin makes accounts, and it does
            // so past these hooks. A code sign-in is refused as a code that did not work,
            // so the screen never tells whether an address has an account here.
            if (!accounts.selfSignUp) {
              if (ctx?.path === OTP_SIGN_IN_PATH) {
                throw new APIError("BAD_REQUEST", { message: "Invalid OTP", code: "INVALID_OTP" });
              }
              throw new APIError("BAD_REQUEST", {
                message: "registration_closed",
                code: "registration_closed",
              });
            }
            if (mayCreateAccount(ctx?.path, creating.emailVerified)) return;
            // Short and machine-shaped on purpose: the OAuth callback sends the browser
            // back with the code as `error` and the message as its description, where
            // the owner can see both; without a code it answers 400 instead. The screen
            // they land on says the readable thing.
            throw new APIError("BAD_REQUEST", {
              message: "unverified_provider_email",
              code: "unverified_provider_email",
            });
          },
          // An account row appearing while a sign-in is being confirmed IS the
          // registration — whichever of the three ways confirmed it.
          after: async (created, ctx) => {
            // Invitations sent to this email before it had an account become roles now,
            // whichever way it signed in. Awaited so the projects are in
            // the panel the first time it opens; a failure costs the invitation, not
            // the sign-in.
            await redeemInvites(created.email, created.id).catch((error: unknown) => {
              logger.error("auth.redeem_invites.failed", {
                userId: created.id,
                error: error instanceof Error ? error.message : String(error),
              });
            });
            const method = ctx ? signInMethodOf(ctx) : null;
            if (method === null || !ctx?.request) return;
            registeredRequests.add(ctx.request);
            captureAccountSignedUp(created.id, created.email, method);
            await accounts.registered(created.id, ctx.request.headers.get("cookie"));
          },
        },
      },
      session: {
        create: {
          // Every completed sign-in creates a session, a registration included —
          // which is what the mark above rules out for the sign-in event.
          after: async (created, ctx) => {
            const method = ctx ? signInMethodOf(ctx) : null;
            if (method === null || !ctx?.request) return;
            if (!registeredRequests.has(ctx.request)) {
              // A provider's callback carries no body to read the address off; the event
              // goes out without it rather than not at all.
              captureAccountSignedIn(created.userId, emailFromBody(ctx.body), method);
            }
            // The browser that just signed in sets the account's language, on every
            // sign-in rather than only at registration: with no switcher
            // anywhere, signing in again from a differently-configured browser is
            // how an owner moves the panel and the mail to the other language.
            //
            // Best-effort, and last: the session row already exists, so letting a
            // transient database error out of this hook would turn a completed
            // sign-in into an error page. The owner would then see the panel in the
            // language they had before, which is a wrong language, not a lost account.
            try {
              await ctx.context.internalAdapter.updateUser(created.userId, {
                locale: pickBrowserLocale(ctx.request.headers.get("accept-language")),
              });
            } catch (error: unknown) {
              logger.error("auth.locale.write_failed", {
                userId: created.userId,
                error: error instanceof Error ? error.message : String(error),
              });
            }
            // After the language write, so a listener reads the language just set.
            accounts.sessionOpened(
              created.userId,
              ctx.request.headers.get("cookie"),
              registeredRequests.has(ctx.request),
            );
          },
        },
      },
    },
    rateLimit: {
      // Better Auth enables rate limiting only in production by default; force it
      // on so the resend-frequency rule behaves identically in every environment.
      enabled: true,
      // In Postgres, so both machines count one budget and a deploy resets nothing.
      customStorage: authRateLimitStorage(cfg.AUTH_OTP_RESEND_WINDOW_SECONDS),
      customRules: {
        [OTP_SEND_PATH]: {
          window: cfg.AUTH_OTP_RESEND_WINDOW_SECONDS,
          max: cfg.AUTH_OTP_RESEND_MAX,
        },
        // Better Auth's own rule for /sign-in/* is three tries in ten seconds, which
        // would answer before the per-address count ever ran out — the owner would get
        // fewer tries than the product promises and a pause it never named.
        // What replaces it is a ceiling, not a budget: the pause an owner is meant to
        // meet is the per-address one, so this has to stay well clear of it. It counts
        // by client address and it counts refusals too — including the ones our own
        // gate throws — and its window restarts on every request, so a figure merely
        // adjacent to the address budget would hold an owner who used theirs up, and a
        // shared egress would make one owner's fumbling everyone else's lockout. Four
        // full budgets is the headroom; what is left is a cap on how much password
        // hashing one address can ask of the machine.
        [PASSWORD_SIGN_IN_PATH]: {
          window: cfg.AUTH_OTP_RESEND_WINDOW_SECONDS,
          max: (cfg.AUTH_OTP_ALLOWED_ATTEMPTS + 1) * 4,
        },
        // The Google and GitHub buttons leave the page, so pressing Back and pressing it again
        // is an ordinary thing to do — and the default /sign-in/* rule would answer
        // the third try in ten seconds with a refusal the screen has no wording for.
        // The same headroom as above, for the same reason: what is left is a ceiling
        // on how many round trips one client address can start, not a budget an owner
        // is meant to run out of.
        [SOCIAL_SIGN_IN_PATH]: {
          window: cfg.AUTH_OTP_RESEND_WINDOW_SECONDS,
          max: (cfg.AUTH_OTP_ALLOWED_ATTEMPTS + 1) * 4,
        },
      },
    },
    plugins: [
      emailOTP({
        expiresIn: cfg.AUTH_OTP_TTL_SECONDS,
        allowedAttempts: cfg.AUTH_OTP_ALLOWED_ATTEMPTS,
        // Development stacks sign in with the fixed code (config-driven,
        // empty in real production); `undefined` falls back to the built-in
        // random generator, so the fixed code never verifies there.
        generateOTP: () => cfg.AUTH_FIXED_OTP === "" ? undefined : cfg.AUTH_FIXED_OTP,
        async sendVerificationOTP({ email, otp }, ctx) {
          // With registration closed a code goes only to an address that has an account.
          // Nothing tells the asker which it was: the screen moves on to the code step
          // either way, and an unsent code reads as a wrong one.
          if (!accounts.selfSignUp && ctx !== undefined) {
            const existing = await ctx.context.internalAdapter.findUserByEmail(email);
            if (existing === null) return;
          }
          try {
            // The code is read on the page that asked for it, so it travels in the
            // language that page was shown in — the browser's. The account
            // may not exist yet, and after this sign-in its language will be this one.
            await sendOtpEmail(
              email,
              otp,
              pickBrowserLocale(ctx?.request?.headers.get("accept-language")),
            );
          } catch (error: unknown) {
            // Better Auth awaits this but swallows a throw (the endpoint returns
            // 200), so mark the failure and let buildOtpDeliveryGuard surface it.
            // deliverWithRetry logs delivery failures, but a config/unexpected
            // error throws before the retry loop and would otherwise vanish — log
            // here so an operator has a signal behind the owner's generic error.
            logger.error("auth.otp.send_failed", {
              email: maskEmail(email),
              error: error instanceof Error ? error.message : String(error),
            });
            // Mark this request; the after-hook on the sign-in send path consumes
            // it. Server-API calls (auth.api.*) have no request and nothing to
            // surface to — marks on other OTP flows are simply never consumed.
            if (ctx?.request) recordSendFailure(ctx.request);
          }
        },
      }),
      // The stack's own provider, when it has one. Mounted either way: the plugin
      // list is a fixed tuple, and its own endpoints are closed in the before-hook.
      genericOAuth({ config: own ? [ownProviderEntry(own, cfg.BETTER_AUTH_URL)] : [] }),
      // Signs the access tokens /mcp accepts. The issuer is the panel origin, not the
      // auth mount: discovery lives at the origin root, where chats look for it.
      jwt({ jwt: { issuer: cfg.BETTER_AUTH_URL } }),
      // OAuth authorization server for chat connections (remote MCP).
      // Chats register through dynamic registration or name a Client ID Metadata
      // Document as their client_id (cimd below); authorize without a session goes to
      // the login page, and signing in finishes the flow. A chat the owner has not
      // allowed yet stops at the consent page, which names everything it will be
      // able to do. The protected resource is the MCP endpoint itself, path
      // included: RFC 9728 has a client compare `resource` with the address it was
      // given, and the Claude and ChatGPT directories check exactly that.
      mcp({
        loginPage: "/login",
        consentPage: CONSENT_PAGE,
        resource: mcpEndpointUrl(),
        accessTokenExpiresIn: MCP_ACCESS_TOKEN_TTL_SECONDS,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        // One protected resource: every client may ask for it, including the ones
        // registered before per-client resource links existed.
        enforcePerClientResources: false,
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: "mcp-2026-07-28" }),
      // The door an admin's invite link opens.
      inviteLinkPlugin(),
      // Must stay last so cookies set by server actions are forwarded correctly.
      nextCookies(),
    ],
  };
}

export type Auth = ReturnType<typeof betterAuth<AppAuthOptions>>;

let instance: Auth | undefined;

/** Memoized auth instance backed by Postgres; lazy because next build runs env-less. */
export function getAuth(): Auth {
  instance ??= betterAuth(
    buildAuthOptions(drizzleAdapter(getDb(), { provider: "pg", schema })),
  );
  return instance;
}
