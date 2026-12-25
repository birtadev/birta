import { getPublicBaseUrl } from "@/lib/config";

/**
 * The one owner of the /mcp path literal: the endpoint URL agents connect to. Built on
 * the public origin rather than the auth settings, and kept apart from the session
 * checks: the docs and articles that print it are prepared by the release, where the
 * auth secret is never present and nothing may reach for the session.
 */
export function mcpEndpointUrl(): string {
  return `${getPublicBaseUrl()}/mcp`;
}
