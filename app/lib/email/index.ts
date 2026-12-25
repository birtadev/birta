/**
 * Public entry for the mail layer. A thin barrel so callers import from
 * "@/lib/email" while the orchestration lives in send.ts — tests can then reach
 * the real send.ts even when a suite mocks this module boundary.
 */
export { EmailDeliveryError, deliverWithRetry, sendOtpEmail } from "@/lib/email/send";
export { renderOtpEmail } from "@/lib/email/template";
export type { EmailContent, EmailMessage, EmailProvider } from "@/lib/email/types";
