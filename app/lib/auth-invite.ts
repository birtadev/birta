// The door an invite link opens, as a Better Auth plugin so the session
// it starts is the library's own: same cookie, same row, same lifetime as any sign-in.
//
// POST, not GET: the invite page asks for one press before using the link, because a
// mail scanner that follows every link in an email would otherwise spend it.

import { panelPath } from "@/lib/panel/path";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint, originCheckMiddleware } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import * as z from "zod";

import { consumeInviteToken } from "@/lib/admin/invite-link";
import { requirePasswordSetup, SET_PASSWORD_PATH } from "@/lib/account/password-setup";
import { mailEnabled } from "@/lib/config";

export const INVITE_ACCEPT_PATH = "/invite-link/accept";

/** Where the panel starts. */
const PANEL_PATH = panelPath();

export function inviteLinkPlugin(): BetterAuthPlugin {
  return {
    id: "invite-link",
    endpoints: {
      acceptInviteLink: createAuthEndpoint(
        INVITE_ACCEPT_PATH,
        {
          method: "POST",
          body: z.object({ token: z.string().min(1).max(200) }),
          use: [originCheckMiddleware],
        },
        async (ctx) => {
          const userId = await consumeInviteToken(ctx.body.token);
          // Used, replaced, expired or never issued read the same: the link does not work.
          if (userId === null) throw new APIError("BAD_REQUEST", { message: "Invalid invite link.", code: "INVALID_INVITE_LINK" });
          const user = await ctx.context.internalAdapter.findUserById(userId);
          if (user === null) throw new APIError("BAD_REQUEST", { message: "Invalid invite link.", code: "INVALID_INVITE_LINK" });
          // Without mail the link is the only way back in, so it always asks for a new
          // password — before the session exists, so no panel page can be
          // reached in between.
          const withPassword = !mailEnabled();
          if (withPassword) await requirePasswordSetup(userId);
          const session = await ctx.context.internalAdapter.createSession(userId);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ redirect: withPassword ? SET_PASSWORD_PATH : PANEL_PATH });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
}
