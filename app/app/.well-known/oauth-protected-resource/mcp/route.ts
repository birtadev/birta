// RFC 9728 path-suffixed lookup: some MCP clients request the metadata at
// /.well-known/oauth-protected-resource/mcp for the resource at /mcp. Same
// document as the parent route.
export { GET, OPTIONS } from "../route";
