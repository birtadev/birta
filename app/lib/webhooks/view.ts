// A webhook as the settings page holds it, and how an untrusted answer is
// narrowed to one. Apart from the store so the browser can import it: nothing here
// touches the database or the key.

export type MessageMode = "mention" | "all";
export type AgentScope = "any" | "selected";

/** A webhook as the page reads it: everything but the key, which is never sent back. */
export interface WebhookView {
  id: string;
  name: string;
  url: string;
  hasKey: boolean;
  enabled: boolean;
  onMessage: boolean;
  messageMode: MessageMode;
  agentScope: AgentScope;
  handles: string[];
  onLead: boolean;
  lastFailed: boolean;
}

/** One own field of an untrusted body; inherited names read as absent. */
export function field(body: unknown, name: string): unknown {
  if (typeof body !== "object" || body === null || !Object.hasOwn(body, name)) return undefined;
  return Reflect.get(body, name);
}

/** Whether an untrusted answer is a webhook as the page reads one. */
export function isWebhookView(value: unknown): value is WebhookView {
  return (
    typeof field(value, "id") === "string" &&
    typeof field(value, "name") === "string" &&
    typeof field(value, "url") === "string" &&
    typeof field(value, "enabled") === "boolean" &&
    Array.isArray(field(value, "handles"))
  );
}
