/**
 * Shared shapes for the pluggable mail layer. Kept in their own file
 * so providers and the orchestrator import them without a cycle through index.
 */

/** The provider-independent parts of a message: what the owner reads. */
export interface EmailContent {
  subject: string;
  html: string;
  text: string;
}

/** A fully addressed message ready to hand to a delivery provider. */
export interface EmailMessage extends EmailContent {
  to: string;
  from: string;
}

/**
 * A mail-delivery backend. Implementations deliver the message or throw on
 * failure — the orchestrator turns a throw into a retry and, once retries are
 * spent, a visible error for the owner (no silent failure).
 */
export interface EmailProvider {
  send(message: EmailMessage): Promise<void>;
}
