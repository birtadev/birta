import { ConnectBlock } from "@/components/connect-block";
import { mcpEndpointUrl } from "@/lib/mcp/endpoint";

/** What an empty "Home" or "My projects" offers instead of a list: connecting an agent. */
export function NoProjects(): React.JSX.Element {
  return <ConnectBlock mcpUrl={mcpEndpointUrl()} />;
}
