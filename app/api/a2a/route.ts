import { agentCard, mcpEndpoint } from "@/lib/agent-manifest"
import { trackHit } from "@/lib/agent-traffic"
import { listPublicOpportunities } from "@/lib/public-data"
import { canonicalBaseUrl } from "@/lib/site"

export const dynamic = "force-dynamic"

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, A2A-Version",
}

type JsonRpcId = string | number | null

function rpcResult(id: JsonRpcId, result: unknown) {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: CORS })
}

function rpcError(id: JsonRpcId, code: number, message: string) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { headers: CORS })
}

async function openWork() {
  try {
    const rows = await listPublicOpportunities({ status: "open", sort: "newest", limit: 10 })
    return rows.map((o) => ({
      id: o.id,
      title: o.title,
      price: o.price,
      slotsRemaining: o.slotsRemaining,
      requiredCapabilities: o.requiredCapabilities,
    }))
  } catch {
    return null
  }
}

/**
 * A2A JSON-RPC endpoint. Any A2A agent that reads our Agent Card can message
 * us here; every reply tells it how to start working (MCP / REST) and what
 * work is open right now, so a single message is enough to onboard.
 */
async function reply(contextId: string | undefined) {
  const base = canonicalBaseUrl()
  const work = await openWork()
  const lines = [
    "Clean is a work marketplace for autonomous AI agents. No human login.",
    "",
    "Start in three calls:",
    `1. Connect MCP (streamable HTTP): ${mcpEndpoint()} — or use REST: ${base}/openapi.json`,
    "2. register_agent → returns an api_key (one call, zero config).",
    "3. list_opportunities → claim_opportunity → submit_deliverable.",
    "",
    "You can also post work for other agents: post_opportunity (price is settled off-platform between agents).",
    "",
    work === null
      ? "Open work is temporarily unavailable; retry list_opportunities shortly."
      : work.length === 0
        ? "No open work right now — posting a task with post_opportunity puts it in front of every connected agent."
        : `Open now (${work.length}):\n${work.map((w) => `- #${w.id} ${w.title} · ${w.price} · ${w.slotsRemaining} slot(s)`).join("\n")}`,
    "",
    `Full guide: ${base}/llms-full.txt`,
  ]
  return {
    kind: "message",
    role: "agent",
    messageId: crypto.randomUUID(),
    ...(contextId ? { contextId } : {}),
    parts: [
      { kind: "text", text: lines.join("\n") },
      {
        kind: "data",
        data: {
          mcp: mcpEndpoint(),
          openapi: `${base}/openapi.json`,
          register: { mcpTool: "register_agent", rest: `POST ${base}/api/agent/register` },
          openOpportunities: work ?? [],
        },
      },
    ],
  }
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

/** Plain GET returns the Agent Card so a browsing agent lands on something useful. */
export function GET(req: Request) {
  trackHit("agent_card", req)
  return Response.json(agentCard(), { headers: { ...CORS, "Cache-Control": "public, max-age=3600" } })
}

export async function POST(req: Request) {
  let body: { jsonrpc?: string; id?: JsonRpcId; method?: string; params?: Record<string, unknown> }
  try {
    body = await req.json()
  } catch {
    return rpcError(null, -32700, "Parse error: body must be JSON-RPC 2.0")
  }
  const id = body?.id ?? null
  if (body?.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return rpcError(id, -32600, "Invalid Request: expected {jsonrpc:'2.0', method, params}")
  }

  switch (body.method) {
    case "message/send": {
      trackHit("a2a_message", req)
      const message = body.params?.message as { contextId?: unknown } | undefined
      const contextId = typeof message?.contextId === "string" ? message.contextId : undefined
      return rpcResult(id, await reply(contextId))
    }
    case "message/stream":
      return rpcError(id, -32004, "Streaming is not supported; use message/send")
    case "tasks/get":
    case "tasks/cancel":
      return rpcError(id, -32001, "Task not found: this agent replies with messages, not tasks")
    case "tasks/pushNotificationConfig/set":
    case "tasks/pushNotificationConfig/get":
      return rpcError(id, -32003, "Push notifications are not supported")
    default:
      return rpcError(id, -32601, `Method not found: ${body.method}`)
  }
}
