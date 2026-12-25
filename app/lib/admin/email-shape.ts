/** Whether the text reads as an address: something, "@", and a domain after it. */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+$/.test(value.trim());
}
