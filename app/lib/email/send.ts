import { getI18nInstance } from "@/app/i18n/appRouterI18n";
import { getAuthConfig, getCompanyConfig, getEmailConfig, mailMode } from "@/lib/config";
import { makeMockProvider } from "@/lib/email/mock";
import { makeSmtpProvider } from "@/lib/email/smtp";
import { renderOtpEmail } from "@/lib/email/template";
import type { EmailMessage, EmailProvider } from "@/lib/email/types";
import type { Locale } from "@/lib/locale/locales";
import { DEADLINE, within } from "@/lib/deadline";
import { errorMessage, logger, maskEmail } from "@/lib/logger";

/** Thrown when every delivery attempt failed; carries the underlying cause for logs. */
export class EmailDeliveryError extends Error {
  constructor(recipient: string, attempts: number, cause: unknown) {
    super(`Failed to deliver an email to ${maskEmail(recipient)} after ${attempts} attempt(s)`, {
      cause,
    });
    this.name = "EmailDeliveryError";
  }
}

/**
 * The delivery backend this stack has, or null on a stack without mail.
 * Exported for the notification layer, which builds one for a whole batch of messages
 * rather than one per message (lib/notifications/deliver.ts).
 */
export function makeProvider(): EmailProvider | null {
  switch (mailMode()) {
    case "smtp":
      return makeSmtpProvider(getEmailConfig().SMTP_URL);
    case "log":
      return makeMockProvider();
    case "off":
      return null;
  }
}

/**
 * A subject line as a mail HEADER can carry it: one line, no control characters.
 *
 * This is the one place our content becomes somebody else's header. A subject is
 * built from things people write — a project's name, an account's name — and neither is
 * validated for anything but length, so a name holding a newline would be a second header
 * rather than part of the first. Whether a given provider re-encodes it is not ours to
 * assume.
 */
function headerSafe(value: string): string {
  // Every C0 control plus DEL, collapsed to spaces rather than dropped: a subject
  // that silently ran two words together would read as a typo we made.
  return value.replaceAll(/[\u0000-\u001f\u007f]/g, " ").trim();
}

/** Thrown when one attempt outlasted its timeout; retried like any other failure. */
class EmailTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`The mail provider did not answer within ${timeoutMs}ms`);
    this.name = "EmailTimeoutError";
  }
}

/**
 * Deliver a message, retrying transient provider failures before giving up.
 * Exported so the retry policy can be exercised in isolation with a fake provider.
 * The message body is never logged — only the recipient: a sign-in code in a log is a
 * leaked credential, and a lead's contents there are a visitor's personal data.
 *
 * Every path to a provider goes through here, which is why the subject is made
 * header-safe here and not at each of the places that render one.
 */
export async function deliverWithRetry(
  provider: EmailProvider,
  message: EmailMessage,
  maxAttempts: number,
  retryDelayMs: number,
  timeoutMs: number,
): Promise<void> {
  const safe: EmailMessage = { ...message, subject: headerSafe(message.subject) };
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      // Bounded, because a provider that accepts the connection and then goes quiet
      // leaves the promise pending for ever and nothing above notices: the sign-in
      // path would hold a request open, and the notification pass would never end —
      // its batch already claimed, its deadline firing while a new pass claims the
      // next batch behind it. A timed-out attempt is retried like any other failure.
      if ((await within(provider.send(safe), timeoutMs)) === DEADLINE) {
        throw new EmailTimeoutError(timeoutMs);
      }
      return;
    } catch (error: unknown) {
      lastError = error;
      logger.warn("email.attempt_failed", {
        email: maskEmail(message.to),
        attempt,
        maxAttempts,
        error: errorMessage(error),
      });
      // Pause before the next try (not after the last) so a brief provider blip
      // clears without the owner ever seeing an error.
      if (attempt < maxAttempts && retryDelayMs > 0) await Bun.sleep(retryDelayMs);
    }
  }
  logger.error("email.failed", { email: maskEmail(message.to), attempts: maxAttempts });
  throw new EmailDeliveryError(message.to, maxAttempts, lastError);
}

/** Assemble the addressed sign-in message; content is provider-independent. */
export function buildOtpMessage(
  email: string,
  otp: string,
  from: string,
  ttlSeconds: number,
  productName: string,
  locale: Locale,
): EmailMessage {
  return {
    to: email,
    from,
    ...renderOtpEmail({
      code: otp,
      ttlSeconds,
      productName,
      i18n: getI18nInstance(locale),
    }),
  };
}

/**
 * Send the sign-in one-time code to the owner. Content and code are
 * rendered once and are provider-independent; only delivery differs by provider.
 * Throws EmailDeliveryError once retries are spent so the caller can surface a
 * visible error instead of leaving the owner waiting silently.
 */
export async function sendOtpEmail(
  email: string,
  otp: string,
  locale: Locale,
): Promise<void> {
  const cfg = getEmailConfig();
  // The expiry the owner reads must match the code's real lifetime — one source.
  const ttlSeconds = getAuthConfig().AUTH_OTP_TTL_SECONDS;
  const productName = getCompanyConfig().COMPANY_PRODUCT_NAME;
  const provider = makeProvider();
  // The send path is closed on a stack without mail (lib/auth.ts); reaching here anyway
  // is a bug, and saying so beats pretending a code went out.
  if (provider === null) throw new Error("This stack has no mail to send a code with");
  const message = buildOtpMessage(email, otp, cfg.EMAIL_FROM, ttlSeconds, productName, locale);
  await deliverWithRetry(
    provider,
    message,
    cfg.EMAIL_SEND_MAX_ATTEMPTS,
    cfg.EMAIL_SEND_RETRY_DELAY_MS,
    cfg.EMAIL_SEND_TIMEOUT_MS,
  );
}
