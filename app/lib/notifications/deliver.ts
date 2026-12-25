// How every notification is delivered, and how every one of them fails.
//
// Mail here is send-and-forget: no retries beyond the provider's own, no delivery
// mark in the panel, and no failure that reaches the person whose action caused it.
// One unreachable address must not cost the other recipients their copy, and a
// digest that never arrives loses nothing — the lead, the remark and the feed all
// stand in the panel.
//
// A deliverer is built once per batch of messages, which is what the sweep sends. That
// is not only cheaper than reading the settings per recipient: building it is also the
// check that this stack can address a message AT ALL, and the sweep makes it before
// claiming anything, so a misconfigured deployment fails with its queue intact.
//
// The access mail builds its own, per message, and that is on purpose: telling somebody
// they were let into a project happens where a grant happens, and a grant is one
// person at a time even when a creation names twenty. Hoisting it would mean either a
// second notify path for batches or a "do not tell anyone" flag on the grant — and a
// flag on the one function that decides a grant happened is how a surface ends up
// silently telling nobody.

import { deliverWithRetry, makeProvider } from "@/lib/email/send";
import { getEmailConfig } from "@/lib/config";
import type { EmailContent } from "@/lib/email/types";
import { errorMessage, logQuietly } from "@/lib/logger";

import type { Recipient } from "./recipients";

/**
 * Hands one rendered message to one person and swallows the failure into the log,
 * reporting whether the provider took it. False is what the count of a pass is built
 * from: a stack whose credential is wrong addresses everything and delivers nothing,
 * and a log line saying it sent fifty digests would be the opposite of a signal.
 */
export type Deliverer = (
  recipient: Recipient,
  content: EmailContent,
  context: Record<string, string>,
) => Promise<boolean>;

/** Read the mail settings and build the deliverer they describe. Throws on a bad stack. */
export function makeDeliverer(): Deliverer {
  const cfg = getEmailConfig();
  const provider = makeProvider();
  // A stack without mail sends nothing, and that is not a failure: nothing
  // is marked "not sent", because nothing was ever promised.
  if (provider === null) return async () => true;
  return async (recipient, content, context) => {
    try {
      await deliverWithRetry(
        provider,
        { to: recipient.email, from: cfg.EMAIL_FROM, ...content },
        cfg.EMAIL_SEND_MAX_ATTEMPTS,
        cfg.EMAIL_SEND_RETRY_DELAY_MS,
        cfg.EMAIL_SEND_TIMEOUT_MS,
      );
      return true;
    } catch (error: unknown) {
      logQuietly("warn", "notifications.delivery_failed", {
        ...context,
        error: errorMessage(error),
      });
      return false;
    }
  };
}
