import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { oauthClient } from "@/lib/db/schema";

// How a tool named itself on its last confirmed connection, or empty when it did not.

/** A stored client name, trimmed; empty when there is none. */
export function toolName(stored: string | null | undefined): string {
  return stored?.trim() ?? "";
}

/** The name an online chat registered under, or "" when it gave none. */
export async function registeredClientName(clientId: string): Promise<string> {
  const [row] = await getDb()
    .select({ name: oauthClient.name })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId))
    .limit(1);
  return toolName(row?.name);
}
