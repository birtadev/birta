import type { MessageDescriptor } from "@lingui/core";

/** The sentence that says a person or a project is closed, and why; whom to turn to follows it. */
export interface RefusalReasons {
  accountSuspended: MessageDescriptor;
  projectBlocked: MessageDescriptor;
  /** The same in a mail, which names the product. */
  accountSuspendedMail(productName: string): MessageDescriptor;
  /** The same in a mail, which names the project. */
  projectBlockedMail(projectName: string, address: string): MessageDescriptor;
}
