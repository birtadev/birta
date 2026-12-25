// Receiving one send's body. The version limit bounds what is
// buffered — the stream is abandoned the moment it is crossed — and the receive
// deadline bounds how long a send may take to arrive. Unlike lib/request-body.ts,
// a stream that breaks or runs out of time is its own outcome: the send was never
// judged, so the address is not used up.

export type ReceivedBody =
  | { kind: "ok"; bytes: Uint8Array; contentType: string }
  | { kind: "too-large" }
  | { kind: "failed"; why: "timeout" | "broken" };

const TIMED_OUT = Symbol("timed-out");

/** Join the collected chunks into one buffer. */
function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

/** Abandon the stream; a sender already gone can't make that fail the answer. */
async function cancelQuietly(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    await reader.cancel();
  } catch (_error: unknown) {
    // Nothing to do: the stream is dropped either way.
  }
}

/** Read a send's body under the version limit and the receive deadline. */
export async function receiveBody(
  req: Request,
  maxBytes: number,
  deadlineMs: number,
): Promise<ReceivedBody> {
  const contentType = req.headers.get("content-type") ?? "";
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const body = req.body;
  if (body === null) return { kind: "ok", bytes: new Uint8Array(0), contentType };

  const reader = body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), deadlineMs);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), timeout]);
      if (next === TIMED_OUT) {
        await cancelQuietly(reader);
        return { kind: "failed", why: "timeout" };
      }
      if (next.done) break;
      size += next.value.byteLength;
      // Nothing past the ceiling will be looked at, so stop holding it.
      if (size > maxBytes) {
        await cancelQuietly(reader);
        return { kind: "too-large" };
      }
      chunks.push(next.value);
    }
  } catch (_error: unknown) {
    return { kind: "failed", why: "broken" };
  } finally {
    clearTimeout(timer);
  }
  return { kind: "ok", bytes: concat(chunks, size), contentType };
}
