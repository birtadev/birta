import { msg } from "@lingui/core/macro";

import type { RefusalReasons } from "@/lib/extension-points/refusal-reasons";

/** On an instance of one's own the decision is its administrator's. */
export const refusalReasons: RefusalReasons = {
  accountSuspended: msg`Your account has been suspended by an administrator.`,
  projectBlocked: msg`This project has been blocked by an administrator.`,
  accountSuspendedMail: (productName) => msg`Your ${productName} account has been suspended by an administrator.`,
  projectBlockedMail: (projectName, address) =>
    msg`Your project ${projectName} (${address}) has been blocked by an administrator.`,
};
