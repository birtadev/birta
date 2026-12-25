import { oauthClient, oauthRefreshToken } from "@/lib/db/schema";

import type { TestDb } from "./test-db";

/** What one seeded chat grant looks like; the defaults make a live, unnamed one. */
export interface GrantSeed {
  userId: string;
  clientId: string;
  name?: string | null;
  redirectUris?: string[];
  /** False seeds a grant whose refresh token has expired: no longer a connection. */
  live?: boolean;
}

/**
 * Seed a chat's OAuth grant the way the provider leaves it: the client registered once
 * (shared across grants), a refresh token per grant.
 */
export async function seedGrant(db: TestDb, seed: GrantSeed): Promise<void> {
  const now = new Date();
  await db
    .insert(oauthClient)
    .values({
      id: `app-${seed.clientId}`,
      clientId: seed.clientId,
      name: seed.name ?? null,
      redirectUris: seed.redirectUris ?? ["https://chat.example/callback"],
      tokenEndpointAuthMethod: "none",
      disabled: false,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();
  const key = `${seed.clientId}-${seed.userId}-${Math.random().toString(36).slice(2)}`;
  await db.insert(oauthRefreshToken).values({
    id: `token-${key}`,
    token: `rt-${key}`,
    expiresAt: new Date(now.getTime() + (seed.live === false ? -1_000 : 7_200_000)),
    clientId: seed.clientId,
    userId: seed.userId,
    scopes: ["openid", "offline_access"],
    createdAt: now,
  });
}
