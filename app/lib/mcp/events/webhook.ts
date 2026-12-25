// How Birta POSTs to an agent's webhook (the MCP events extension's webhook
// mode, a profile of Standard Webhooks). The URL comes from the agent, so every request
// is treated as aimed at an address of an attacker's choosing: https only, no redirects,
// and the address the name resolves to is checked when the connection is made — not when
// the subscription was taken — so a name that later points inside the network is refused.

import { createHmac } from "node:crypto";
import dns from "node:dns";
import https from "node:https";
import { BlockList, isIP } from "node:net";

/** What one POST came back with, in the extension's error categories. */
export type WebhookResult =
  | { ok: true; status: number; body: string }
  | { ok: false; status: number | null; error: WebhookError };

/** The `lastError` categories of the extension; nothing raw from the endpoint is kept. */
export type WebhookError = "connection_refused" | "timeout" | "tls_error" | "http_4xx" | "http_5xx";

/** A signed POST, as delivery and the verification handshake both send it. */
export interface WebhookPost {
  url: string;
  secret: string;
  subscriptionId: string;
  webhookId: string;
  body: string;
}

/** How a POST leaves the process; tests pass their own. */
export type SendWebhook = (post: WebhookPost) => Promise<WebhookResult>;

// A delivery that hangs is a failed one; the extension leaves the wait to the server.
const TIMEOUT_MS = 5000;
// The answer is read only for the verification echo, which is tiny.
const MAX_ANSWER_BYTES = 4096;

// Addresses that are not globally routable (IANA special-purpose registries).
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001::", 23],
  ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(net, bits, "ipv6");
}

/** Whether an address is one a webhook may be delivered to. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 4) return !PRIVATE.check(address, "ipv4");
  // IPv4-mapped IPv6 (::ffff:0:0/96) is refused outright: BlockList matches every IPv4
  // address against that subnet, so it cannot sit in the list, and no callback needs it.
  if (new URL(`http://[${address}]`).hostname.startsWith("[::ffff:")) return false;
  return !PRIVATE.check(address, "ipv6");
}

/** Whether a callback URL is acceptable on its face: https, a host, no credentials. */
export function isCallbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return false;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    return host !== "" && (isIP(host) === 0 || isPublicAddress(host));
  } catch (_error: unknown) {
    return false;
  }
}

/** The Standard Webhooks signature of one request: `v1,` and base64 HMAC-SHA256. */
export function signWebhook(secret: string, webhookId: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const mac = createHmac("sha256", key).update(`${webhookId}.${timestamp}.${body}`).digest("base64");
  return `v1,${mac}`;
}

// Node calls a custom lookup in two shapes: with `all: true` it expects the list, without
// it a single address and its family.
type LookupAnswer = (
  error: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

// Resolves the name and refuses it unless every address is public: one private answer is
// enough to refuse, because the connection may pick any of them.
export function publicLookup(host: string, options: { all?: boolean } | undefined, callback: LookupAnswer): void {
  const all = options?.all === true;
  dns.lookup(host, { all: true }, (error, addresses) => {
    if (error) return callback(error, all ? [] : "");
    const [first] = addresses;
    if (!first || !addresses.every((entry) => isPublicAddress(entry.address))) {
      const refused: NodeJS.ErrnoException = new Error(`${host} does not resolve to a public address`);
      refused.code = "ECONNREFUSED";
      return callback(refused, all ? [] : "");
    }
    if (all) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
}

/** The extension's category for a failed connection. */
function connectionError(error: NodeJS.ErrnoException): WebhookError {
  const code = error.code ?? "";
  if (code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT") return "timeout";
  if (code.startsWith("ERR_TLS") || code.includes("CERT") || /certificate|tls|ssl/i.test(error.message)) {
    return "tls_error";
  }
  return "connection_refused";
}

/** The production way to POST: signed, https, public addresses only, redirects not followed. */
export const sendWebhook: SendWebhook = async (post) => {
  const timestamp = Math.floor(Date.now() / 1000);
  return await postJson(post.url, post.body, {
    "webhook-id": post.webhookId,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": signWebhook(post.secret, post.webhookId, timestamp, post.body),
    "x-mcp-subscription-id": post.subscriptionId,
  });
};

/**
 * One JSON POST to an address somebody outside chose: https only, public addresses only
 * (checked when the connection is made), a deadline on the whole exchange, redirects
 * never followed. The caller's headers ride beside the content ones.
 */
export async function postJson(
  url: string,
  body: string,
  extraHeaders: Record<string, string>,
): Promise<WebhookResult> {
  if (!isCallbackUrl(url)) return { ok: false, status: null, error: "connection_refused" };
  const headers = {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(body)),
    ...extraHeaders,
  };
  return await new Promise<WebhookResult>((resolve) => {
    const request = https.request(url, { method: "POST", headers, lookup: publicLookup }, (response) => {
      const status = response.statusCode ?? 0;
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        if (size >= MAX_ANSWER_BYTES) return;
        chunks.push(chunk);
        size += chunk.length;
      });
      response.on("end", () => {
        const answer = Buffer.concat(chunks).subarray(0, MAX_ANSWER_BYTES).toString("utf8");
        // A redirect is a failure, never followed: it could point anywhere.
        if (status >= 200 && status < 300) resolve({ ok: true, status, body: answer });
        else resolve({ ok: false, status, error: status >= 500 ? "http_5xx" : "http_4xx" });
      });
    });
    // A deadline on the whole exchange, not an idle timer: an endpoint that drips a byte
    // every few seconds would otherwise hold the request open for as long as it likes.
    // It settles the answer itself: once the response has begun, destroying the request
    // need not surface as a request error.
    const deadline = setTimeout(() => {
      resolve({ ok: false, status: null, error: "timeout" });
      request.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    }, TIMEOUT_MS);
    request.on("close", () => clearTimeout(deadline));
    request.on("error", (error: NodeJS.ErrnoException) => {
      resolve({ ok: false, status: null, error: connectionError(error) });
    });
    request.end(body);
  });
}
