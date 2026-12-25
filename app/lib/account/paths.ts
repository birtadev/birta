/**
 * Where the panel keeps the account's own settings. A module of its own,
 * so presentational components can link to it without
 * pulling anything else in.
 */
import { panelPath } from "@/lib/panel/path";

export const SETTINGS_PATH = panelPath("/settings");

/** The endpoints behind the webhooks section on that page. */
export const WEBHOOKS_API = "/api/account/webhooks";
export const WEBHOOK_TEST_API = "/api/account/webhooks/test";
