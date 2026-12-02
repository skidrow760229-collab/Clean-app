import { mcpManifest } from "@/lib/agent-manifest"
import { trackHit } from "@/lib/agent-traffic"

export const dynamic = "force-dynamic"

/** MCP Server Card location proposed for auto-discovery (SEP-1649); same document as /.well-known/mcp.json. */
export async function GET(req: Request) {
  trackHit("mcp_manifest", req)
  return Response.json(mcpManifest(), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  })
}
