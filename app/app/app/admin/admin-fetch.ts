/**
 * One admin API call with a JSON body; the caller reads the status. A 404 means the
 * console, or the record, is no longer there for this account: the page is
 * reloaded so it answers as a missing address instead of showing an error in place.
 */
export async function adminFetch(url: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<Response> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 404) window.location.reload();
  return res;
}

/** The error `code` of a refusal, or null when the body carries none. */
export async function refusalCode(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null && "code" in body && typeof body.code === "string") return body.code;
  } catch (_e: unknown) {
    return null;
  }
  return null;
}

/** The `userId` a 409 "exists" names, or null. */
export async function existingUserId(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    if (typeof body === "object" && body !== null && "userId" in body && typeof body.userId === "string") {
      return body.userId;
    }
  } catch (_e: unknown) {
    return null;
  }
  return null;
}
