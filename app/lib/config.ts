import { z } from "zod";

import { MAX_CREATE_EMAILS } from "./projects/access-limits";

/**
 * Single entry point for reading the environment. Use these getters everywhere
 * instead of touching `process.env` directly. Validation is lazy (on first call,
 * not at import) so importing this module has no side effects — `next build`,
 * which loads modules without runtime env, does not fail.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]),
  DATABASE_URL: z.string().url(),
});

export type Config = z.infer<typeof envSchema>;

/** Core app settings, validated on first use. */
export function getConfig(): Config {
  return envSchema.parse(process.env);
}

const migrationEnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_URL_UNPOOLED: z.string().url().optional(),
});

/**
 * Where migrations connect. The migrator holds a session-level advisory lock, which a
 * transaction-mode pooler (PgBouncer, a `-pooler` host) lands on one server connection and
 * releases on another — the lock leaks and every later boot waits on it forever. So an
 * instance whose DATABASE_URL is pooled sets the direct string as DATABASE_URL_UNPOOLED;
 * one with a direct DATABASE_URL needs nothing. A pooled address here stops the boot instead of hanging.
 */
export function getMigrationDatabaseUrl(): string {
  const env = migrationEnvSchema.parse(process.env);
  const url = env.DATABASE_URL_UNPOOLED ?? env.DATABASE_URL;
  if (new URL(url).hostname.includes("-pooler")) {
    throw new Error(
      "migrations need a direct (non-pooled) database connection: set DATABASE_URL_UNPOOLED to the address without -pooler",
    );
  }
  return url;
}

const s3EnvSchema = z.object({
  S3_ENDPOINT: z.string().url(),
  // Credentials are not read here: Bun.S3Client picks them up from the standard
  // S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY env (falling back to AWS_* — which is
  // what most S3-compatible storages hand out), so nothing is duplicated.
  // Served build output lives here; preserved sources live in S3_SOURCES_BUCKET.
  S3_BUCKET: z.string().min(1),
  S3_SOURCES_BUCKET: z.string().min(1),
});

export type S3Config = z.infer<typeof s3EnvSchema>;

/** S3 settings, validated on first use. */
export function getS3Config(): S3Config {
  return s3EnvSchema.parse(process.env);
}

const publishEnvSchema = z.object({
  // Package-validation ceilings; configurable per environment, no in-code defaults.
  // What a whole package may weigh is NOT here: that limit is common to every account
  // and lives in the code.
  MAX_FILE_BYTES: z.coerce.number().int().positive().default(26214400),
  MAX_FILE_COUNT: z.coerce.number().int().positive().default(2000),
});

export type PublishConfig = z.infer<typeof publishEnvSchema>;

/** Upload-validation limits, validated on first use. */
export function getPublishConfig(): PublishConfig {
  return publishEnvSchema.parse(process.env);
}

const leadFormEnvSchema = z.object({
  // Ceilings on what an agent may declare. The server is the source of
  // truth: raising a value here widens what is accepted without any code change.
  LEAD_FORM_MAX_PER_PROJECT: z.coerce.number().int().positive().default(5),
  LEAD_FORM_MAX_FIELDS: z.coerce.number().int().positive().default(20),
  // Applies to every identifier in the contract — the form's key, each field's
  // key and each choice value — because all three are matched the same way.
  LEAD_FORM_MAX_KEY_LENGTH: z.coerce.number().int().positive().default(64),
  // Labels are display text, not contract, so they get their own longer ceiling.
  LEAD_FORM_MAX_LABEL_LENGTH: z.coerce.number().int().positive().default(120),
  LEAD_FORM_MAX_OPTIONS: z.coerce.number().int().positive().default(30),
});

export type LeadFormConfig = z.infer<typeof leadFormEnvSchema>;

/** Lead-form declaration limits, validated on first use. */
export function getLeadFormConfig(): LeadFormConfig {
  return leadFormEnvSchema.parse(process.env);
}

const leadEnvSchema = z.object({
  // Bounds on what one submission may carry. The server is the source of
  // truth here too: get_form and the embedding instruction read these values, so
  // raising one widens what is accepted — and what is documented — with no code change.
  LEAD_MAX_SHORT_VALUE_LENGTH: z.coerce.number().int().positive().default(500),
  LEAD_MAX_LONG_VALUE_LENGTH: z.coerce.number().int().positive().default(5000),
  // An address longer than this cannot be delivered to (RFC 5321's path ceiling).
  LEAD_MAX_EMAIL_LENGTH: z.coerce.number().int().positive().default(254),
  // Counted on the digits themselves, so the written form stays the visitor's own.
  LEAD_PHONE_MIN_DIGITS: z.coerce.number().int().positive().default(4),
  LEAD_PHONE_MAX_DIGITS: z.coerce.number().int().positive().default(20),
  // The range and precision a number field accepts. Signed on purpose: a form may
  // collect a temperature or a balance.
  LEAD_NUMBER_MIN: z.coerce.number().default(-1000000000),
  LEAD_NUMBER_MAX: z.coerce.number().default(1000000000),
  LEAD_NUMBER_MAX_DECIMALS: z.coerce.number().int().nonnegative().default(4),
  // The window a picked day may fall in, counted from the day of submission: wide
  // enough back for a birth date, far enough ahead for a booking.
  LEAD_DATE_PAST_YEARS: z.coerce.number().int().positive().default(120),
  LEAD_DATE_FUTURE_YEARS: z.coerce.number().int().positive().default(10),
  LEAD_MAX_BYTES: z.coerce.number().int().positive().default(65536),
  // How often one visitor may submit, and how many leads a project may take in a
  // window — the two floods a public endpoint has to survive.
  LEAD_MAX_PER_VISITOR: z.coerce.number().int().positive().default(5),
  LEAD_VISITOR_WINDOW_SECONDS: z.coerce.number().int().positive().default(600),
  LEAD_MAX_PER_PROJECT: z.coerce.number().int().positive().default(200),
  LEAD_PROJECT_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
});

export type LeadConfig = z.infer<typeof leadEnvSchema>;

/** Lead intake limits (value lengths, size, frequency), validated on first use. */
export function getLeadConfig(): LeadConfig {
  return leadEnvSchema.parse(process.env);
}

// The request header the caller's address is read from: by the sign-in rate limiter, the
// visit counter, the form limit and a password's pause. It must be one the client cannot
// write: a server in front that replaces X-Forwarded-For with the address it saw (Caddy
// does by default) makes that `x-forwarded-for`. Lowercase, as headers compare.
const clientIpHeader = z
  .string()
  .regex(/^[a-z0-9-]+$/)
  .default("x-forwarded-for");

/** The header the caller's address is read from, on its own: read on every site request. */
export function getClientIpHeader(): string {
  return clientIpHeader.parse(process.env.AUTH_CLIENT_IP_HEADER);
}

const authEnvSchema = z
  .object({
    // Deployment mode set per stack (compose: development). NODE_ENV cannot carry
    // this signal: the Next standalone server force-sets it to "production", so the
    // local compose stack and real production are indistinguishable through it.
    APP_ENV: z.enum(["production", "development"]).default("production"),
    BETTER_AUTH_SECRET: z.string().min(32),
    // Fixed one-time code for non-production stacks ("000000" locally); empty
    // string disables it — REQUIRED to be empty in real production. Must match
    // the length of generated codes (6 digits) so the sign-in form fits both.
    AUTH_FIXED_OTP: z
      .union([z.literal(""), z.string().regex(/^\d{6}$/)])
      .default(""),
    // Browser-facing origin of the admin panel (cookie scheme follows it).
    BETTER_AUTH_URL: z.string().url(),
    // Extra origins the panel is reachable from (comma-separated, e.g. the
    // local proxy domain); empty string means the base URL only.
    AUTH_TRUSTED_ORIGINS: z
      .string()
      .default(
        "https://claude.ai,https://chatgpt.com,https://chat.openai.com,https://cursor.com",
      ),
    AUTH_OTP_TTL_SECONDS: z.coerce.number().int().positive().default(600),
    AUTH_OTP_ALLOWED_ATTEMPTS: z.coerce.number().int().positive().default(5),
    // Resend frequency: at most AUTH_OTP_RESEND_MAX sends per window.
    AUTH_OTP_RESEND_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(60),
    AUTH_OTP_RESEND_MAX: z.coerce.number().int().positive().default(1),
    AUTH_CLIENT_IP_HEADER: clientIpHeader,
    // Session lives until explicit sign-out; long TTL with rolling refresh.
    AUTH_SESSION_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(31536000),
    AUTH_SESSION_UPDATE_AGE_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(86400),
    // How long an invite link an admin issues stays usable.
    AUTH_INVITE_LINK_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(604800),
  })
  .refine((env) => env.APP_ENV !== "production" || env.AUTH_FIXED_OTP === "", {
    // A fixed code in production unlocks every account — fail the deploy at startup.
    message: "AUTH_FIXED_OTP must be empty when APP_ENV=production",
    path: ["AUTH_FIXED_OTP"],
  });

export type AuthConfig = z.infer<typeof authEnvSchema>;

/** Auth settings (one-time codes, sessions), validated on first use. */
export function getAuthConfig(): AuthConfig {
  return authEnvSchema.parse(process.env);
}

/** The pair that has to arrive together, named once so the check cannot miss one. */
const GOOGLE_SIGNIN_KEYS = [
  "GOOGLE_SIGNIN_CLIENT_ID",
  "GOOGLE_SIGNIN_CLIENT_SECRET",
] as const;

/**
 * Unset and empty mean the same thing here. A stack that leaves the feature alone
 * still passes the vars down as empty strings — compose spells an optional var
 * `${VAR-}` — so an empty value has to
 * read as "not configured" rather than as a configured empty client id.
 */
function optionalEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

// Whether Google is a way into an account here is a property of the stack, the same
// way real mail delivery is: a deployment that has not been issued its own
// OAuth client simply shows no Google button. Its own schema rather than authEnvSchema,
// which every stack reads — adding the pair there would force every stack to
// name them.
const googleSignInEnvSchema = z
  .object({
    GOOGLE_SIGNIN_ENABLED: z.string().optional(),
    GOOGLE_SIGNIN_CLIENT_ID: z.string().optional(),
    GOOGLE_SIGNIN_CLIENT_SECRET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // Off unless switched on; a mistyped value is still refused below.
    const enabled = optionalEnv(env.GOOGLE_SIGNIN_ENABLED) ?? "false";
    if (enabled !== "true" && enabled !== "false") {
      // Required like every other setting, and spelled out rather than assumed: an
      // unset or mistyped switch would read as "off" and the button would simply
      // never appear, which is the kind of silence an operator chases for an hour.
      ctx.addIssue({
        code: "custom",
        path: ["GOOGLE_SIGNIN_ENABLED"],
        message: 'GOOGLE_SIGNIN_ENABLED must be "true" or "false"',
      });
      return;
    }
    if (enabled !== "true") return;
    // Half a client is worse than none: the button would appear and every press would
    // end on Google's error page, so fail the stack at startup instead.
    for (const key of GOOGLE_SIGNIN_KEYS) {
      if (optionalEnv(env[key]) === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when Google sign-in is enabled`,
        });
      }
    }
  });

export interface GoogleSignInConfig {
  clientId: string;
  clientSecret: string;
}

/**
 * Google OAuth client for signing owners in, or null when this stack has none —
 * which is what keeps the button and its divider off the sign-in screen entirely.
 */
export function getGoogleSignInConfig(): GoogleSignInConfig | null {
  const env = googleSignInEnvSchema.parse(process.env);
  if (optionalEnv(env.GOOGLE_SIGNIN_ENABLED) !== "true") return null;
  // superRefine guarantees both values in the enabled branch.
  return {
    clientId: optionalEnv(env.GOOGLE_SIGNIN_CLIENT_ID)!,
    clientSecret: optionalEnv(env.GOOGLE_SIGNIN_CLIENT_SECRET)!,
  };
}

/** The GitHub pair, named once for the same reason as Google's. */
const GITHUB_SIGNIN_KEYS = [
  "GITHUB_SIGNIN_CLIENT_ID",
  "GITHUB_SIGNIN_CLIENT_SECRET",
] as const;

// GitHub is a way in by the same rule as Google: a property of the stack,
// switched on its own, so an instance can carry either provider, both or neither.
const githubSignInEnvSchema = z
  .object({
    GITHUB_SIGNIN_ENABLED: z.string().optional(),
    GITHUB_SIGNIN_CLIENT_ID: z.string().optional(),
    GITHUB_SIGNIN_CLIENT_SECRET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // Off unless switched on; a mistyped value is still refused below.
    const enabled = optionalEnv(env.GITHUB_SIGNIN_ENABLED) ?? "false";
    if (enabled !== "true" && enabled !== "false") {
      ctx.addIssue({
        code: "custom",
        path: ["GITHUB_SIGNIN_ENABLED"],
        message: 'GITHUB_SIGNIN_ENABLED must be "true" or "false"',
      });
      return;
    }
    if (enabled !== "true") return;
    for (const key of GITHUB_SIGNIN_KEYS) {
      if (optionalEnv(env[key]) === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when GitHub sign-in is enabled`,
        });
      }
    }
  });

export interface GitHubSignInConfig {
  clientId: string;
  clientSecret: string;
}

/** GitHub OAuth app for signing owners in, or null when this stack has none. */
export function getGitHubSignInConfig(): GitHubSignInConfig | null {
  const env = githubSignInEnvSchema.parse(process.env);
  if (optionalEnv(env.GITHUB_SIGNIN_ENABLED) !== "true") return null;
  // superRefine guarantees both values in the enabled branch.
  return {
    clientId: optionalEnv(env.GITHUB_SIGNIN_CLIENT_ID)!,
    clientSecret: optionalEnv(env.GITHUB_SIGNIN_CLIENT_SECRET)!,
  };
}

/** Everything the stack's own provider needs besides its switch. */
const OAUTH_SIGNIN_KEYS = [
  "OAUTH_SIGNIN_NAME",
  "OAUTH_SIGNIN_CLIENT_ID",
  "OAUTH_SIGNIN_CLIENT_SECRET",
  "OAUTH_SIGNIN_AUTHORIZATION_URL",
  "OAUTH_SIGNIN_TOKEN_URL",
  "OAUTH_SIGNIN_USERINFO_URL",
  "OAUTH_SIGNIN_SCOPE",
  "OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL",
] as const;

// A third way in by the same rule as Google and GitHub, except that the provider is
// not one Better Auth knows by name: an OAuth 2.0 / OpenID Connect provider described
// entirely by the stack — its name on the button, its three endpoints and the scope that
// releases the address.
const ownProviderEnvSchema = z
  .object({
    OAUTH_SIGNIN_ENABLED: z.string().optional(),
    OAUTH_SIGNIN_NAME: z.string().optional(),
    OAUTH_SIGNIN_CLIENT_ID: z.string().optional(),
    OAUTH_SIGNIN_CLIENT_SECRET: z.string().optional(),
    OAUTH_SIGNIN_AUTHORIZATION_URL: z.string().optional(),
    OAUTH_SIGNIN_TOKEN_URL: z.string().optional(),
    OAUTH_SIGNIN_USERINFO_URL: z.string().optional(),
    OAUTH_SIGNIN_SCOPE: z.string().optional(),
    OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    // Off unless switched on; a mistyped value is still refused below.
    const enabled = optionalEnv(env.OAUTH_SIGNIN_ENABLED) ?? "false";
    if (enabled !== "true" && enabled !== "false") {
      ctx.addIssue({
        code: "custom",
        path: ["OAUTH_SIGNIN_ENABLED"],
        message: 'OAUTH_SIGNIN_ENABLED must be "true" or "false"',
      });
      return;
    }
    if (enabled !== "true") return;
    for (const key of OAUTH_SIGNIN_KEYS) {
      const value = optionalEnv(env[key]);
      if (value === undefined) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when OAUTH_SIGNIN_ENABLED is true`,
        });
        continue;
      }
      // The token travels to these addresses, so anything but https is refused.
      if (key.endsWith("_URL") && !URL.canParse(value)) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must be a URL`,
        });
      } else if (key.endsWith("_URL") && new URL(value).protocol !== "https:") {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must be an https URL`,
        });
      }
      if (
        key === "OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL" &&
        value !== "true" &&
        value !== "false"
      ) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} must be "true" or "false"`,
        });
      }
    }
  });

export interface OwnProviderConfig {
  /** What the sign-in button calls the provider. */
  name: string;
  clientId: string;
  clientSecret: string;
  authorizationUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string[];
  /** Whether an address opens an account only when the provider says it is verified. */
  requireVerifiedEmail: boolean;
}

/** The stack's own OAuth provider for signing owners in, or null when this stack has none. */
export function getOwnProviderConfig(): OwnProviderConfig | null {
  const env = ownProviderEnvSchema.parse(process.env);
  if (optionalEnv(env.OAUTH_SIGNIN_ENABLED) !== "true") return null;
  // superRefine guarantees every value in the enabled branch.
  return {
    name: optionalEnv(env.OAUTH_SIGNIN_NAME)!,
    clientId: optionalEnv(env.OAUTH_SIGNIN_CLIENT_ID)!,
    clientSecret: optionalEnv(env.OAUTH_SIGNIN_CLIENT_SECRET)!,
    authorizationUrl: optionalEnv(env.OAUTH_SIGNIN_AUTHORIZATION_URL)!,
    tokenUrl: optionalEnv(env.OAUTH_SIGNIN_TOKEN_URL)!,
    userInfoUrl: optionalEnv(env.OAUTH_SIGNIN_USERINFO_URL)!,
    scopes: optionalEnv(env.OAUTH_SIGNIN_SCOPE)!.split(/\s+/),
    requireVerifiedEmail:
      optionalEnv(env.OAUTH_SIGNIN_REQUIRE_VERIFIED_EMAIL) === "true",
  };
}

// The public site shares the admin origin (one Next app), so its base URL is
// BETTER_AUTH_URL. Read on its own — the base is needed on public pages that
// don't otherwise require the full auth config to be present.
const publicSiteEnvSchema = z.object({
  BETTER_AUTH_URL: z.string().url(),
});

// NODE_ENV alone, and required — no default, so a stack that forgets it fails loudly
// instead of quietly picking a behaviour. Its own schema rather than getConfig's,
// which also demands DATABASE_URL: reading a file off disk has no business needing a
// database to be configured.
const runtimeEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]),
});

/**
 * True on a built server, false under `next dev` and in tests. Distinct from
 * isDevStack(): that answers which deployment this is, this answers whether the
 * process rebuilds itself — which is what decides if a file may be cached in memory.
 */
export function isProductionRuntime(): boolean {
  return runtimeEnvSchema.parse(process.env).NODE_ENV === "production";
}

const appSecretEnvSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
});

/**
 * The signing key of this installation. Read on its own — the review grant and the
 * version cookie sign with it but have no business requiring the whole
 * sign-in configuration to be present just to verify a signature.
 */
export function getAppSecret(): string {
  return appSecretEnvSchema.parse(process.env).BETTER_AUTH_SECRET;
}

/**
 * Absolute origin the panel is served from — the base for canonical URLs, the sitemap and Open Graph images. Reuses
 * BETTER_AUTH_URL rather than a second env var that would have to stay in sync.
 */
export function getPublicBaseUrl(): string {
  return publicSiteEnvSchema.parse(process.env).BETTER_AUTH_URL;
}

/**
 * True if the value is a sender address (`local@domain.tld`) or the friendly
 * "Name <local@domain.tld>" form. Validated at startup so a typo fails fast here
 * instead of surfacing only as a provider rejection on the first send.
 */
function isValidEmailFrom(value: string): boolean {
  const angled = value.trim().match(/<([^<>]+)>\s*$/);
  const address = angled ? angled[1].trim() : value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
}

const emailEnvSchema = z
  .object({
    // Where mail goes: an SMTP server as a URL, e.g.
    // "smtps://user:password@smtp.example.com:465". Any SMTP service will do — the
    // product knows no provider by name. Empty means the stack has no mail: nothing is
    // sent, sign-in by email takes a password instead of a code, and no screen
    // promises an email.
    SMTP_URL: z
      .union([
        z.literal(""),
        z
          .string()
          .url()
          .refine((value) => /^smtps?:\/\//.test(value), {
            message: "SMTP_URL must start with smtp:// or smtps://",
          }),
      ])
      .default(""),
    // From shown to the owner: a bare address or "Name <addr>". Shape-checked so a typo
    // fails at startup; required only where mail is actually sent.
    EMAIL_FROM: z
      .string()
      .refine((value) => value === "" || isValidEmailFrom(value), {
        message: 'EMAIL_FROM must be an email address or "Name <email>"',
      })
      .default(""),
    // Delivery retry policy (server is source of truth): total attempts and the
    // pause between them. A transient provider failure is retried before the owner
    // sees an error, so a blip doesn't leave them without a code.
    EMAIL_SEND_MAX_ATTEMPTS: z.coerce.number().int().positive().default(3),
    EMAIL_SEND_RETRY_DELAY_MS: z.coerce
      .number()
      .int()
      .nonnegative()
      .default(500),
    // How long one attempt may take before it counts as failed. A server that accepts
    // a connection and then never answers would otherwise leave the send pending for
    // ever — which the owner would see as a sign-in code that never arrives, and the
    // notification pass as a pass that never ends.
    // Capped at two minutes: this is one attempt, there are several of them, and the
    // whole point is that a caller is released — see NOTIFICATION_SWEEP_SECONDS on what
    // a delay past the 32-bit ceiling does to a timer.
    EMAIL_SEND_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(120_000)
      .default(15000),
  })
  .refine((env) => env.SMTP_URL === "" || env.EMAIL_FROM !== "", {
    message: "EMAIL_FROM is required when SMTP_URL is set",
    path: ["EMAIL_FROM"],
  });

export type EmailConfig = z.infer<typeof emailEnvSchema>;

/** Mail-delivery settings (server, sender, retry), validated on first use. */
export function getEmailConfig(): EmailConfig {
  return emailEnvSchema.parse(process.env);
}

/**
 * How this stack treats mail, the one question every surface asks:
 * - "smtp": emails go out through the configured SMTP server;
 * - "log": a development stack signing in with the fixed code — it behaves as a stack
 *   with mail, but an email is only a log line (nobody reads a dev mailbox);
 * - "off": no mail at all.
 */
export type MailMode = "smtp" | "log" | "off";

export function mailMode(): MailMode {
  if (getEmailConfig().SMTP_URL !== "") return "smtp";
  // Read raw: the auth settings validate the fixed code (and forbid it in production);
  // the mail question only needs to know whether there is one.
  return (process.env.AUTH_FIXED_OTP ?? "") === "" ? "off" : "log";
}

/** Whether this stack has mail — emails, codes and the promises of them on screens. */
export function mailEnabled(): boolean {
  return mailMode() !== "off";
}

const stackEnvSchema = z.object({
  // Optional only because `next build` prerenders static pages env-less; a
  // missing value reads as production, so dev-only tooling never bakes into
  // static HTML. Runtime stacks always set APP_ENV (see authEnvSchema).
  APP_ENV: z.enum(["production", "development"]).optional(),
});

/** True on development stacks (mock-auth ones); the env-less build prerender counts as production. */
export function isDevStack(): boolean {
  return stackEnvSchema.parse(process.env).APP_ENV === "development";
}

const logEnvSchema = z.object({
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type LogConfig = z.infer<typeof logEnvSchema>;

/** Logger settings, validated on first use. */
export function getLogConfig(): LogConfig {
  return logEnvSchema.parse(process.env);
}

// Language is not configuration: one deploy serves both, and which one a request
// gets is decided per surface in lib/locale.

/** Exported for extensions that read settings of their own. */
export const companyEnvSchema = z.object({
  // The product's name, shown wherever it speaks of itself: screens, mail, the MCP server.
  COMPANY_PRODUCT_NAME: z.string().min(1).default("Birta"),
});

export type CompanyConfig = z.infer<typeof companyEnvSchema>;

/** The product's name, validated on first use. */
export function getCompanyConfig(): CompanyConfig {
  return companyEnvSchema.parse(process.env);
}

/**
 * Lowercase connector slug — the MCP server key an owner types
 * (`claude mcp add … <slug>`) and the serverInfo name the client sees. Derived
 * from the product name so it tracks the brand from config ("Birta" →
 * "birta") without a second env var to keep in sync. Deployments currently
 * share one brand, but each still reads its own COMPANY_PRODUCT_NAME, so a future
 * divergence needs no code change here.
 */
export function getConnectorSlug(): string {
  return getCompanyConfig()
    .COMPANY_PRODUCT_NAME.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-+|-+$)/g, "");
}

const analyticsEnvSchema = z.object({
  // Per-environment secret for the daily visitor hash; long enough that the
  // hash can't be brute-forced back to an IP. Rotating it resets daily uniques.
  ANALYTICS_SALT: z.string().min(32),
  // Single service timezone that fixes the "day" boundary for visitor counting
  // (e.g. "UTC"); an IANA name passed straight to Intl.DateTimeFormat. Validated
  // here so a bad value fails at startup, not as a RangeError on every visit.
  ANALYTICS_TIMEZONE: z
    .string()
    .min(1)
    .refine(
      (tz) => {
        try {
          new Intl.DateTimeFormat("en-CA", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      },
      { message: "ANALYTICS_TIMEZONE must be a valid IANA timezone" },
    )
    .default("UTC"),
});

export type AnalyticsConfig = z.infer<typeof analyticsEnvSchema>;

/** Visitor-counting settings (hash salt, day-boundary timezone), validated on first use. */
export function getAnalyticsConfig(): AnalyticsConfig {
  return analyticsEnvSchema.parse(process.env);
}

const publicEnvSchema = z.object({
  // Base domain published sites live under; the project is its left-most label
  // (e.g. SITE_BASE_DOMAIN=pages.example.com → https://<project>.pages.example.com). Sites are
  // always served over https (edge terminates TLS), so returned URLs use https.
  // Note this can differ from the panel host (BETTER_AUTH_URL): an instance
  // may serve sites and the panel/MCP on different domains.
  //
  // Optional: left out — or empty, which is what an unset build argument
  // becomes — the instance is on one address and pages live under the panel's own host
  // (lib/site/addresses.ts). Its absence is a kind of instance, not a missing setting.
  SITE_BASE_DOMAIN: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === "" ? undefined : value.trim(),
    ),
});

export type PublicConfig = z.infer<typeof publicEnvSchema>;

/** Public-facing settings used to build site URLs, validated on first use. */
export function getPublicConfig(): PublicConfig {
  return publicEnvSchema.parse(process.env);
}

/** The raw settings an instance's hosts come from: tells the middleware when to parse them again. */
export function instanceHostsStamp(): string {
  return `${process.env.SITE_BASE_DOMAIN}\n${process.env.BETTER_AUTH_URL}`;
}

// A dotted-quad IPv4 with each octet in 0..255. Validated with a regex (zod v4
// deprecated the chainable .ip()) so a malformed value fails at startup.
const IPV4_RE =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

const domainsEnvSchema = z.object({
  // Public IPv4 of the edge, given to owners as the A-record value and used to
  // verify a connected domain points at us. Subdomain owners CNAME
  // to <project>.<base-domain>, which resolves to this same IP.
  DOMAIN_TARGET_IP: z.string().regex(IPV4_RE, {
    message: "DOMAIN_TARGET_IP must be an IPv4 address",
  }),
  // Verify throttle: at most DOMAIN_VERIFY_MAX manual checks per owner per window.
  // Each check does a live DNS lookup, so this caps outbound resolution a
  // signed-in user can trigger (mirrors the OTP resend limiter).
  DOMAIN_VERIFY_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  DOMAIN_VERIFY_MAX: z.coerce.number().int().positive().default(10),
  // The same for ONE project: how often its domain may be checked, counted
  // from its previous check on any surface — the panel and the agent
  // spend this one window. A refusal here is not a check that failed and leaves the
  // domain's state alone.
  DOMAIN_VERIFY_PROJECT_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60),
  DOMAIN_VERIFY_PROJECT_MAX: z.coerce.number().int().positive().default(1),
});

export type DomainsConfig = z.infer<typeof domainsEnvSchema>;

/** Custom-domain settings (edge IP for A-record + verification), validated on first use. */
export function getDomainsConfig(): DomainsConfig {
  return domainsEnvSchema.parse(process.env);
}

const reviewEnvSchema = z.object({
  // Bounds on reviewing a version. The server is the source of truth:
  // raising a value here widens what is accepted — and what the widget tells the
  // owner — without a code change.
  REVIEW_COMMENT_MAX_LENGTH: z.coerce.number().int().positive().default(2000),
  // Counted over the messages of one project, on all of its versions.
  REVIEW_MAX_COMMENTS_PER_PROJECT: z.coerce
    .number()
    .int()
    .positive()
    .default(1000),
  // How long the host-scoped cookie on a version address stays valid before the
  // browser is bounced back through the panel for a fresh grant. A sitting, not a day:
  // the version's non-page files ride on this cookie without re-checking the panel
  // session, so it is also how long signing out takes to reach them. Renewing costs
  // the owner nothing they can see — two redirects.
  REVIEW_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  // Lifetime of the one-time grant that carries the owner from the panel to the
  // version host. Seconds, not minutes: it only has to survive one redirect.
  REVIEW_GRANT_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  // Lifetime of the handoff the panel gives a reader with no account.
  // Shorter than the grant, deliberately. The gate mints one for any anonymous caller
  // on an open project, so what it bounds is the window in which such a mark could be
  // passed to somebody else — who would then be served as a guest instead of being
  // recognised. It only has to survive one redirect, so seconds is generous.
  REVIEW_HANDOFF_TTL_SECONDS: z.coerce.number().int().positive().default(15),
  // How long a spent grant blocks the panel from minting another for the same browser
  // and version. It is what stops a browser that cannot keep the version host's cookie
  // from bouncing between the two for ever, so it needs to outlive one redirect and
  // little more — long enough to catch the return trip, short enough that a genuine
  // second visit is never refused for long.
  REVIEW_HANDSHAKE_RETRY_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60),
  // How long a guest's nickname stays with their browser on a version opened by link. A
  // year, not a sitting: it is not access to anything — the project's mode is what opens
  // the version, and this only says which nickname the person signing a remark already
  // has. It lasts until the browser's data is cleared, so the only
  // thing that should end it is the browser itself.
  REVIEW_GUEST_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(31536000),
  // Budget on remarks from one address on one version, for a version whose project is
  // open to anyone with the link. The version's own cap is what finally
  // stops a flood; this is what keeps one script from spending it in a second.
  REVIEW_GUEST_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  REVIEW_GUEST_MAX: z.coerce.number().int().positive().default(10),
  // How many people one project may have issued nicknames to. The
  // row is written for an unauthenticated reader, so on a stack whose edge names no
  // client address this is the only thing bounding the table. Well above any real
  // audience for one site: a reader who reaches it is not a reader.
  REVIEW_MAX_GUESTS_PER_PROJECT: z.coerce
    .number()
    .int()
    .positive()
    .default(1000),
  // Wrong project passwords in a row from one browser before input pauses, and how
  // long the pause lasts. What stands between a short password and
  // someone guessing it.
  PROJECT_PASSWORD_MAX_FAILURES: z.coerce.number().int().positive().default(10),
  PROJECT_PASSWORD_PAUSE_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(900),
});

export type ReviewConfig = z.infer<typeof reviewEnvSchema>;

/** Version-review limits and access lifetimes, validated on first use. */
export function getReviewConfig(): ReviewConfig {
  return reviewEnvSchema.parse(process.env);
}

const uploadRateEnvSchema = z.object({
  // How many upload addresses one account may ask for: each takes one send, and a send
  // reads and rewrites up to MAX_FILE_COUNT files, so a script sending round the clock
  // takes the machines away from everyone else. The day's ceiling is what stops such a
  // script; the hour's leaves room for an agent working in bursts.
  UPLOAD_MAX_PER_HOUR: z.coerce.number().int().positive().default(60),
  UPLOAD_MAX_PER_DAY: z.coerce.number().int().positive().default(300),
});

export type UploadRateConfig = z.infer<typeof uploadRateEnvSchema>;

/** Limits on how often one account uploads, validated on first use. */
export function getUploadRateConfig(): UploadRateConfig {
  return uploadRateEnvSchema.parse(process.env);
}

const sharingEnvSchema = z
  .object({
    // Throttle on giving access to a project: at most ACCESS_GRANT_MAX
    // attempts per account per window. The refusals an owner needs to read tell an
    // email with no account apart from one that already has access, which is what an
    // account-existence probe wants; the owner needs that wording, so this is what
    // keeps it from being run over a list.
    ACCESS_GRANT_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(300),
    ACCESS_GRANT_MAX: z.coerce.number().int().positive().default(20),
    // The same budget for the addresses a CREATION names, counted the same
    // way — one slot per address — but its own allowance, because one legitimate action
    // here spends a whole list at once. Sharing the grant's twenty would mean a single
    // typo in a list of twelve locked the owner out of fixing it, and out of the access
    // block on Settings with it.
    ACCESS_CREATE_MAX: z.coerce.number().int().positive().default(100),
    // And its own again for the addresses a SHARE names from an agent. List
    // sized, so a legitimate list goes through, but well under the creation's: a creation
    // is bounded by the projects an account may hold, while sharing one existing project could
    // otherwise be run down a long list of addresses to learn which of them have accounts
    // here — which is what all three of these budgets exist to bound.
    ACCESS_SHARE_MAX: z.coerce.number().int().positive().default(40),
    // A ceiling on how many DIFFERENT people one account sends invitation emails to per
    // window (lib/projects/invite-recipients.ts): the throttles above reset in minutes,
    // and on their own let one account mail strangers all day under our name. Accounts
    // younger than INVITE_NEW_ACCOUNT_DAYS get the smaller INVITE_NEW_ACCOUNT_RECIPIENTS_MAX.
    INVITE_RECIPIENTS_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(86400),
    INVITE_RECIPIENTS_MAX: z.coerce.number().int().positive().default(50),
    INVITE_NEW_ACCOUNT_RECIPIENTS_MAX: z.coerce
      .number()
      .int()
      .positive()
      .default(50),
    INVITE_NEW_ACCOUNT_DAYS: z.coerce.number().int().nonnegative().default(0),
  })
  .refine(
    (env) =>
      Math.min(env.ACCESS_SHARE_MAX, env.ACCESS_CREATE_MAX) >=
      MAX_CREATE_EMAILS,
    {
      // Both list budgets are spent per address against the same cap, so an allowance
      // below it makes a full list impossible to send at all — and the answer would tell
      // the owner to try again in a moment, for ever. The invariant belongs to the cap,
      // not to one of the two. Fails the first call that reads this config (validation
      // here is lazy by design, see the header), which is loud rather than silent.
      message: `ACCESS_SHARE_MAX and ACCESS_CREATE_MAX must each be at least ${MAX_CREATE_EMAILS} — the most addresses one call may name`,
      path: ["ACCESS_SHARE_MAX"],
    },
  );

export type SharingConfig = z.infer<typeof sharingEnvSchema>;

/** Limits on sharing a project, validated on first use. */
export function getSharingConfig(): SharingConfig {
  return sharingEnvSchema.parse(process.env);
}

const notificationEnvSchema = z
  .object({
    // How long a digest window stays open: the first lead — or the first
    // remark — of a project opens one, everything arriving inside it folds in, and the
    // mail leaves when it closes. Configuration rather than a number in code for the
    // reason every timing here is: a stack has to be able to shorten it to see the
    // feature work without waiting a quarter of an hour.
    // Capped at a day: a digest window longer than that is not a digest, and every one
    // of these numbers ends up as a timer argument — past what a 32-bit delay holds, a
    // timer does not wait longer, it fires immediately and for ever.
    NOTIFICATION_WINDOW_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .max(86_400)
      .default(900),
    // How often the server looks for windows whose time is up. Zero switches the
    // background pass off entirely, which is what a test process and a plain `next dev`
    // run on: nothing then starts a timer nobody asked for.
    //
    // It is also the granularity of the window above: a window closes on the first pass
    // after its time, never before it, so this is how late a digest can be — not how
    // early.
    //
    // Read as a string first, and an empty one is refused rather than coerced. This is
    // the one field here where zero MEANS something, and `z.coerce.number()` turns "" into
    // zero — so a variable left blank in a deployment would switch every notification off
    // for good, silently, which is the failure the boot check exists to catch.
    // Capped at an hour for the reason above, and because the sweep interval is the
    // granularity of the window: an interval longer than the window it closes would make
    // every digest late by the difference.
    NOTIFICATION_SWEEP_SECONDS: z
      .string()
      .trim()
      .min(1)
      .transform((value) => Number(value))
      .pipe(z.number().int().nonnegative().max(3_600))
      .default(60),
  })
  .refine(
    (env) => env.NOTIFICATION_SWEEP_SECONDS <= env.NOTIFICATION_WINDOW_SECONDS,
    {
      // The interval is the granularity of the window, so an interval longer than the
      // window makes every digest late by the difference — quietly, on a stack that boots
      // and looks well. Checked rather than trusted to the comments above.
      message:
        "NOTIFICATION_SWEEP_SECONDS must not exceed NOTIFICATION_WINDOW_SECONDS",
      path: ["NOTIFICATION_SWEEP_SECONDS"],
    },
  );

export type NotificationConfig = z.infer<typeof notificationEnvSchema>;

/** Digest window and sweep timings, validated on first use. */
export function getNotificationConfig(): NotificationConfig {
  return notificationEnvSchema.parse(process.env);
}

/** Whether this is a running deployment, asked without validating anything: for the code that reports bad settings. */
export function runsAsDeployment(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Everything wrong with the settings a server cannot run without, one line per setting;
 * empty when it can start. Read once at startup so a missing secret or address stops the
 * server with its name, instead of failing the first request that needs it. Settings of
 * a surface that is switched off (domains without a sites domain) are not asked for.
 */
export function settingsProblems(): string[] {
  const readers: Array<() => unknown> = [
    getConfig,
    getS3Config,
    getPublishConfig,
    getLeadFormConfig,
    getLeadConfig,
    getAuthConfig,
    getGoogleSignInConfig,
    getGitHubSignInConfig,
    getOwnProviderConfig,
    getAppSecret,
    getPublicBaseUrl,
    getEmailConfig,
    getLogConfig,
    getCompanyConfig,
    getAnalyticsConfig,
    getPublicConfig,
    getReviewConfig,
    getUploadRateConfig,
    getSharingConfig,
    getNotificationConfig,
  ];
  // The address for connected domains is asked for only where sites have a domain.
  const sites = process.env.SITE_BASE_DOMAIN ?? "";
  if (sites.trim() !== "") readers.push(getDomainsConfig);
  const problems = new Set<string>();
  for (const read of readers) {
    try {
      read();
    } catch (error: unknown) {
      if (!(error instanceof z.ZodError)) throw error;
      for (const issue of error.issues) problems.add(`${issue.path.join(".")}: ${issue.message}`);
    }
  }
  return [...problems];
}
