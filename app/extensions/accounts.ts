import type { AccountsExtension } from "@/lib/extension-points/accounts";

/** On an instance an administrator opens every account, and nobody else listens to a sign-in. */
export const accounts: AccountsExtension = {
  selfSignUp: false,
  checkConfig(): void {},
  async registered(): Promise<void> {},
  sessionOpened(): void {},
  completed(): void {},
};
