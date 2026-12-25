import { getLogConfig, type LogConfig } from "@/lib/config";

type Level = "debug" | "info" | "warn" | "error";

const ORDER: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

// Validated once on first log call (not at import) so importing stays side-effect-free.
let config: LogConfig | undefined;

/** Emits one JSON line per event; config is read lazily so importing stays side-effect-free. */
function log(level: Level, msg: string, fields?: Record<string, unknown>): void {
  config ??= getLogConfig();
  if (ORDER[level] < ORDER[config.LOG_LEVEL]) return;
  process.stdout.write(
    `${JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields })}\n`,
  );
}

/** Minimal structured logger; swap for a full-featured one when log consumers appear. */
export const logger = {
  debug: (msg: string, fields?: Record<string, unknown>): void => log("debug", msg, fields),
  info: (msg: string, fields?: Record<string, unknown>): void => log("info", msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>): void => log("warn", msg, fields),
  error: (msg: string, fields?: Record<string, unknown>): void => log("error", msg, fields),
};

/**
 * Log without becoming the failure being reported.
 *
 * The logger reads config of its own, so a stack too broken to log would otherwise
 * turn a swallowed error into an unhandled one — on the very paths that swallow
 * because the owner's action must not fail over them.
 */
export function logQuietly(
  level: Level,
  msg: string,
  fields: Record<string, unknown>,
): void {
  try {
    log(level, msg, fields);
  } catch (_error: unknown) {
    // There is nowhere left to report this to.
  }
}

/**
 * A thrown value as a log field. One helper because every path that swallows an error
 * writes this same line, and how a failure reads in the log should change in one edit.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * An address as a log line may carry it: the first character and the domain. Enough to
 * tell deliveries apart and to see whose mail server refused, without the log becoming
 * a list of people.
 */
export function maskEmail(address: string): string {
  const at = address.lastIndexOf("@");
  if (at < 1) return "***";
  return `${address[0]}***${address.slice(at)}`;
}
