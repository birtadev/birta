// Reading a JSON request body under a ceiling.
//
// The ceiling has to bound what is BUFFERED, not merely what is accepted: a declared
// content-length is the caller's claim and a chunked request carries none at all, so
// a reader that buffers first and measures after can be handed as much as the sender
// cares to send. This one reads chunk by chunk and abandons the stream the moment the
// limit is crossed.
//
// Shared by the surfaces that take a body from outside: lead intake, which is public, the
// review widget on a version address and the small
// JSON bodies of the admin routes. Each maps the outcome to its own refusal wording.
//
// The text form exists because a signature is over the BYTES that arrived: re-encoding
// a parsed body would verify a different document than the one that was signed.

export type BoundedJson =
  | { kind: "ok"; value: unknown }
  | { kind: "too-large" }
  | { kind: "unreadable" };

export type BoundedBytes =
  | { kind: "ok"; bytes: Uint8Array }
  | { kind: "too-large" }
  | { kind: "unreadable" };

export type BoundedText =
  | { kind: "ok"; text: string }
  | { kind: "too-large" }
  | { kind: "unreadable" };

/** Join the collected chunks into the single buffer the decoder wants. */
function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

/** Read and parse a JSON body, refusing anything past `maxBytes` without holding it. */
export async function readBoundedJson(req: Request, maxBytes: number): Promise<BoundedJson> {
  const body = await readBoundedText(req, maxBytes);
  if (body.kind !== "ok") return body;
  try {
    return { kind: "ok", value: JSON.parse(body.text) };
  } catch (_error: unknown) {
    return { kind: "unreadable" };
  }
}

/** Read a body as text under the same ceiling — the bytes exactly as they arrived. */
export async function readBoundedText(req: Request, maxBytes: number): Promise<BoundedText> {
  const body = await readBoundedBytes(req, maxBytes);
  if (body.kind !== "ok") return body;
  return { kind: "ok", text: new TextDecoder().decode(body.bytes) };
}

/** Read a raw body under the ceiling — for uploads, where the bytes are the payload. */
export async function readBoundedBytes(req: Request, maxBytes: number): Promise<BoundedBytes> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };

  const body = req.body;
  if (body === null) return { kind: "unreadable" };

  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      // Cancel rather than keep reading: nothing past the ceiling will be looked at,
      // so there is no reason to hold it in memory.
      if (size > maxBytes) {
        await reader.cancel();
        return { kind: "too-large" };
      }
      chunks.push(value);
    }
  } catch (_error: unknown) {
    return { kind: "unreadable" };
  }

  return { kind: "ok", bytes: concat(chunks, size) };
}

// The small JSON objects the panel's own forms send; anything larger is not one of them.
const MAX_JSON_OBJECT_BYTES = 4096;

/** The request's JSON object, or null for anything else — malformed, too big, not an object. */
export async function jsonObject(req: Request): Promise<Record<string, unknown> | null> {
  const body = await readBoundedJson(req, MAX_JSON_OBJECT_BYTES);
  if (body.kind !== "ok") return null;
  const value = body.value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value));
}
