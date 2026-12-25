import type { I18n } from "@lingui/core";

import { ConnectWindow } from "@/components/connect-window";
import type { PanelMenuExtras } from "@/extensions/panel-menu";
import type { PanelFrame } from "@/lib/extension-points/panel";
import { mcpEndpointUrl } from "@/lib/mcp/endpoint";

/** Around a page an instance shows the panel's own menu and the way to connect an agent. */
export async function panelFrame(_userId: string, _i18n: I18n): Promise<PanelFrame<PanelMenuExtras>> {
  return {
    menuBlock: null,
    connect: <ConnectWindow mcpUrl={mcpEndpointUrl()} />,
    menu: null,
    mounts: null,
  };
}
