// Reading the mail a test caused to be sent.
//
// Nothing is mocked at the module level: the stack is pointed at a real SMTP server
// running inside the test process, so a test exercises the actual rendering, the actual
// SMTP provider and the actual retry policy, and asserts on the message that arrived.

import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

import { makeEnvHelpers } from "./env";

/** Env a stack needs before any mail can be rendered and handed to a provider. */
export const MAIL_ENV: Record<string, string> = {
  APP_ENV: "development",
  // Replaced with the capturing server's address by captureMail.
  SMTP_URL: "smtp://127.0.0.1:2525",
  EMAIL_FROM: "Birta <no-reply@instance.example>",
  EMAIL_SEND_MAX_ATTEMPTS: "1",
  EMAIL_SEND_RETRY_DELAY_MS: "0",
  EMAIL_SEND_TIMEOUT_MS: "5000",
  // The mailing list exists where its key is; tests swap the list itself out.
  MAILING_LIST_TIMEOUT_MS: "5000",
  COMPANY_PRODUCT_NAME: "Birta",
  COMPANY_LEGAL_NAME: "SP Krou Tech",
  COMPANY_CONTACT_EMAIL: "hello@instance.example",
  COMPANY_ABUSE_EMAIL: "abuse@birta.example",
  BETTER_AUTH_URL: "https://instance.example",
  SITE_BASE_DOMAIN: "pages.example",
  // The mail paths log their failures, and the logger reads its level on first use.
  LOG_LEVEL: "error",
};

export const MAIL_ENV_KEYS = Object.keys(MAIL_ENV);

const { applyEnv, restoreEnv } = makeEnvHelpers(MAIL_ENV_KEYS);

/** One message as the provider was asked to deliver it. */
export interface SentMail {
  to: string;
  from: string;
  subject: string;
  html: string;
  text: string;
}

/** What a test holds while the mail path is under observation. */
export interface MailCapture {
  sent: SentMail[];
  /** Everything sent to one address, in the order it was handed over. */
  to(email: string): SentMail[];
  /** Put the global fetch and the environment back. */
  restore(): void;
}

/** A parsed sender back in the "Name <address>" form the product configures. */
function fromLine(sender: { name: string; address?: string } | undefined): string {
  if (sender === undefined) return "";
  const address = sender.address ?? "";
  return sender.name === "" ? address : `${sender.name} <${address}>`;
}

/**
 * Point the stack at an SMTP server inside the test process and collect what arrives.
 * Call `restore` in the test's own afterEach.
 *
 * `failFor` makes the server refuse a recipient, the way a bad address does — what
 * "a message that could not be delivered loses nothing" is asserted with. A message is
 * in `sent` before the product's send returns: the server answers only once it is read.
 */
export function captureMail(opts: { failFor?: string } = {}): MailCapture {
  const sent: SentMail[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onRcptTo(address, _session, callback) {
      if (opts.failFor !== undefined && address.address === opts.failFor) {
        callback(new Error("550 rejected"));
        return;
      }
      callback();
    },
    onData(stream, _session, callback) {
      // The server answers the client only once the message is read and recorded.
      void (async (): Promise<void> => {
        try {
          const parsed = await simpleParser(stream);
          const to =
            parsed.to === undefined
              ? ""
              : Array.isArray(parsed.to)
                ? parsed.to.map((a) => a.text).join(", ")
                : parsed.to.text;
          sent.push({
            to,
            // As the product wrote it: "Name <address>" or a bare address.
            from: fromLine(parsed.from?.value[0]),
            subject: parsed.subject ?? "",
            html: typeof parsed.html === "string" ? parsed.html : "",
            text: parsed.text ?? "",
          });
          callback();
        } catch (error: unknown) {
          callback(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    },
  });
  // Bound synchronously on a numeric host, so the port is known right away.
  server.listen(0, "127.0.0.1");
  const address = server.server.address();
  if (address === null || typeof address === "string") throw new Error("the test SMTP server did not bind");
  const savedEnv = applyEnv({ ...MAIL_ENV, SMTP_URL: `smtp://127.0.0.1:${address.port}` });

  return {
    sent,
    to: (email: string) => sent.filter((mail) => mail.to === email),
    restore: () => {
      server.close();
      restoreEnv(savedEnv);
    },
  };
}
