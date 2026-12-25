import { createTransport } from "nodemailer";

import type { EmailMessage, EmailProvider } from "@/lib/email/types";

/**
 * The one transport call we depend on, as a plain function. Narrowing to this seam lets
 * the provider be tested with a fake sender — no network, no module mock.
 */
export type SmtpSend = (payload: {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}) => Promise<unknown>;

/** Provider over an injected send; a rejected send throws and the orchestrator retries it. */
export function makeSmtpProviderFrom(send: SmtpSend): EmailProvider {
  return {
    async send(message: EmailMessage): Promise<void> {
      await send({
        from: message.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });
    },
  };
}

/**
 * Real delivery through any SMTP server, described by one URL — Resend
 * included, through its own SMTP endpoint.
 */
export function makeSmtpProvider(url: string): EmailProvider {
  const transport = createTransport(url);
  return makeSmtpProviderFrom((payload) => transport.sendMail(payload));
}
