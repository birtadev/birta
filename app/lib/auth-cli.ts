import { getAuth } from "@/lib/auth";

// Loaded only by `bunx @better-auth/cli generate --config lib/auth-cli.ts`: the CLI
// needs an eagerly exported `auth` const, while the app itself must stay lazy.
export const auth = getAuth();
