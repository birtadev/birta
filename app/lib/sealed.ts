// Values the app must read back but a database dump must not reveal: AES-256-GCM under a
// key derived from the app secret per purpose, so a copy of the rows alone opens nothing.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { keyFor, type Cipher } from "@/lib/review/carrier";

// A 12-byte nonce is what GCM is specified for.
const NONCE_BYTES = 12;

/** Encrypt for a row: `<nonce>.<ciphertext>.<tag>`, base64url. */
export function sealText(kind: Cipher, plain: string): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyFor(kind), nonce);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [nonce, body, cipher.getAuthTag()].map((part) => part.toString("base64url")).join(".");
}

/** The stored value in the clear, or null when it cannot be read under this key. */
export function openText(kind: Cipher, stored: string | null): string | null {
  if (stored === null) return null;
  const [nonce, body, tag] = stored.split(".");
  if (nonce === undefined || body === undefined || tag === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyFor(kind), Buffer.from(nonce, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  } catch (_error: unknown) {
    return null;
  }
}
