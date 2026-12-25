import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth-schema";

/**
 * A webhook subscription of a connected agent to MCP events (the experimental
 * events extension). Keyed as the extension keys it — principal (account + OAuth client),
 * callback URL, event name and arguments — through a derived id. The secret is the one the
 * agent supplied to verify our signature: kept encrypted (lib/sealed.ts), since signing
 * needs it back, and matched by an HMAC fingerprint, since the ciphertext differs every time.
 */
export const agentEventSubscription = pgTable(
  "agent_event_subscription",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    // The agent's short name at subscribe time: which mentions this subscription receives.
    handle: text("handle").notNull(),
    name: text("name").notNull(),
    url: text("url").notNull(),
    secret: text("secret").notNull(),
    secretFingerprint: text("secret_fingerprint").notNull(),
    refreshBefore: timestamp("refresh_before", { withTimezone: true }).notNull(),
    // Set once the endpoint echoed our verification challenge; delivery waits for it.
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("agent_event_subscription_user_handle_idx").on(table.userId, table.handle)],
);
