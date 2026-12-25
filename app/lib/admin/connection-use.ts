// "Last call" of a person's agent connections, for the admin's record.
// Written on the way in, at most once a minute per connection: the record shows a date,
// and a write on every call would put a row update on the path of every tool call.

import { lt } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { agentConnectionUse } from "@/lib/db/schema";
import { logQuietly } from "@/lib/logger";

const RESOLUTION_MS = 60_000;

/** Note a call through an online connection; never fails the call it rides on. */
export async function noteOnlineUse(userId: string, clientId: string): Promise<void> {
  const now = new Date();
  try {
    await getDb()
      .insert(agentConnectionUse)
      .values({ userId, clientId, lastUsedAt: now })
      .onConflictDoUpdate({
        target: [agentConnectionUse.userId, agentConnectionUse.clientId],
        set: { lastUsedAt: now },
        setWhere: lt(agentConnectionUse.lastUsedAt, new Date(now.getTime() - RESOLUTION_MS)),
      });
  } catch (error: unknown) {
    logQuietly("warn", "admin.connection_use_failed", { error: String(error) });
  }
}
