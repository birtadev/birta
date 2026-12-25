/**
 * What a person pastes to connect an agent to this instance: the plugin install and the
 * prompt for an agent that sets itself up, with the keys of the published plugin package.
 *
 * Deliberately not routed through Lingui: these are shell commands and an instruction
 * addressed to a model, not display copy.
 */

/** The public repository every agent installs its plugin from. */
export const PLUGIN_REPO = "birtadev/plugins";

/** The plugin as marketplaces address it: package name at marketplace name. */
export const PLUGIN_ID = "birta@birta";

/** The plugin's own name, which Hermes enables it by and every client lists its server under. */
export const PLUGIN_NAME = "birta";

/** Claude Code's plugin for an instance: Claude drops a server whose address holds a setting in its chat, so the regular plugin has none. */
const INSTANCE_PLUGIN_ID = "birta-self-hosted@birta";

/** The setting that plugin takes the address of an instance from. */
const PLUGIN_URL_SETTING = "server_url";

/**
 * Installs the plugin on a machine that never had it and points it at an instance, for the
 * agents whose shell does both.
 */
export function instancePluginCommands(tool: "claude-code" | "codex", mcpUrl: string): string {
  if (tool === "claude-code") {
    return [
      `claude plugin marketplace add ${PLUGIN_REPO}`,
      `claude plugin install ${INSTANCE_PLUGIN_ID} --config ${PLUGIN_URL_SETTING}=${mcpUrl}`,
    ].join("\n");
  }
  return [
    `codex plugin marketplace add ${PLUGIN_REPO}`,
    `codex plugin add ${PLUGIN_ID}`,
    `codex mcp add ${PLUGIN_NAME} --url ${mcpUrl}`,
    `codex mcp login ${PLUGIN_NAME}`,
  ].join("\n");
}

/**
 * What a person hands to any agent to connect it to their instance. An agent that can set
 * itself up does; a chat that cannot tells the person where to press instead.
 */
export function instanceConnectPrompt(mcpUrl: string, guideUrl: string): string {
  return `Connect yourself to Birta at ${mcpUrl}. If you can't connect on your own, tell me exactly what to open and what to paste. The guide: ${guideUrl}`;
}
