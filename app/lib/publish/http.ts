/** True when a response value is a plain object whose properties can be read by name. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Render an ISO timestamp as a compact UTC stamp while preserving invalid input. */
export function utcStamp(iso: string): string {
  const when = new Date(iso);
  return Number.isNaN(when.getTime())
    ? iso
    : `${when.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
