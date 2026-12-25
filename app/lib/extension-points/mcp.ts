import type { McpServer } from "@modelcontextprotocol/server";

/** Who watches the online connection's tool calls. */
export interface McpExtension {
  /** Wraps the endpoint once, when the route is built. */
  wrap(handler: (req: Request) => Promise<Response>): (req: Request) => Response | Promise<Response>;
  /**
   * Called for each request's server after every other wrapper, so a call is seen as the
   * agent saw it, refusals included. The returned flush runs once the answer is sent.
   */
  watch(server: McpServer, userId: string): () => Promise<void>;
}
