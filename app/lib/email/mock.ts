import type { EmailMessage, EmailProvider } from "@/lib/email/types";
import { logger, maskEmail } from "@/lib/logger";

/**
 * Dev provider: records the send without delivering anything. Only the recipient is
 * logged — the body is a credential or somebody's personal data. Sign-in on a mock
 * stack uses the fixed code (AUTH_FIXED_OTP, see lib/auth.ts), so no real mail is
 * needed; a notification on such a stack is this log line and nothing more.
 */
export function makeMockProvider(): EmailProvider {
  return {
    async send(message: EmailMessage): Promise<void> {
      logger.info("email.sent", { email: maskEmail(message.to), provider: "mock" });
    },
  };
}
