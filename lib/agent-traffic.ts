import "server-only"

import { after } from "next/server"
import { Redis } from "@upstash/redis"

/**
 * Client classes. `self` is our own promotion probe and is never counted as
 * reach; everything else is real inbound traffic.
 */
export type ClientClass =
  | "ai_crawler"
  | "ai_assistant"
  | "agent_sdk"
  | "probe"
  | "search_bot"
  | "browser"
  | "other"
  | "self"

const RULES: [ClientClass, RegExp][] = [
  ["self", /CleanPromotionBot|CleanSelfTest/i],
  // Live fetches made on behalf of a user/agent session — the highest-intent signal.
  ["ai_assistant", /ChatGPT-User|Claude-User|Claude-Web|Perplexity-User|MistralAI-User|DuckAssistBot|Gemini-Deep-Research/i],
  ["ai_crawler", /GPTBot|OAI-SearchBot|ClaudeBot|anthropic-ai|PerplexityBot|Google-Extended|CCBot|Bytespider|Amazonbot|Applebot-Extended|meta-externalagent|cohere-ai|YouBot|Diffbot|Timpibot|AI2Bot|PetalBot/i],
  // MCP directory / liveness monitors: they prove we are listed, but never act as agents.
  [
    "probe",
    /probe|prober|liveness|census|uptime|health|monitor|scann?er|scan\/|audit|indexer|crawler|crawl\/|registry|directory|catalog|verify|checkup|watch|drift|archive|collector|oracle|rank|bench|scoring|tlog|mcp-index|mcpcost|mcptry|mcpwell|[a-z]Bot\/|\+https?:\/\//i,
  ],
  ["agent_sdk", /python-requests|python-httpx|aiohttp|node-fetch|undici|axios|got\/|curl\/|Wget|Go-http-client|okhttp|openai|langchain|llama.?index|mcp|modelcontextprotocol|claude-code|cursor|^node$|Deno|Bun\//i],
  ["search_bot", /bingbot|Googlebot|YandexBot|Baiduspider|DuckDuckBot|Applebot|SeznamBot|Yeti|Sogou/i],
  ["browser", /Mozilla\/5\.0.*(Chrome|Safari|Firefox|Edg)\//i],
]

export function classifyClient(userAgent: string | null): ClientClass {
  const ua = userAgent?.trim() ?? ""
  if (!ua) return "agent_sdk" // bare HTTP clients often send no UA at all
  for (const [cls, re] of RULES) if (re.test(ua)) return cls
  return "other"
}

/** Surfaces worth measuring. Keep the set small so the funnel stays readable. */
export type Surface =
  | "llms_txt"
  | "llms_full"
  | "openapi"
  | "ai_plugin"
  | "agent_card"
  | "mcp_manifest"
  /** initialize / tools/list / ping etc. — connection only, no work done. */
  | "mcp_handshake"
  /** tools/call — an agent actually used a tool. */
  | "mcp_call"
  /** A2A JSON-RPC message/send — another agent addressed us directly. */
  | "a2a_message"
  | "agents_json"
  | "opportunities_api"
  | "register_attempt"
  | "register_success"

/**
 * Schedules one hit after the response is sent (serverless may drop a bare
 * un-awaited promise). Never throws: a failed counter must not break a
 * discovery document an agent is reading.
 */
export function trackHit(surface: Surface, req: Request): ClientClass {
  const client = classifyClient(req.headers.get("user-agent"))
  if (client === "self") return client
  record(surface, client)
  return client
}

function record(surface: Surface, client: ClientClass): void {
  try {
    after(() => recordHit(surface, client))
  } catch {
    void recordHit(surface, client)
  }
}

// Counters live in Redis, not Postgres: a write per bot request kept Neon compute
// awake around the clock and exhausted the plan's monthly quota.
// The CLEAN2027_ store replaced the original KV_ store, which was deleted upstream.
const redis = new Redis({
  url: (process.env.CLEAN2027_KV_REST_API_URL ?? process.env.KV_REST_API_URL)!,
  token: (process.env.CLEAN2027_KV_REST_API_TOKEN ?? process.env.KV_REST_API_TOKEN)!,
})
const HIT_TTL_SECONDS = 40 * 86_400

function dayKey(day: string) {
  return `agent-hits:${day}`
}

async function recordHit(surface: Surface, client: ClientClass): Promise<void> {
  const key = dayKey(new Date().toISOString().slice(0, 10))
  try {
    const p = redis.pipeline()
    p.hincrby(key, `${surface}|${client}`, 1)
    p.expire(key, HIT_TTL_SECONDS)
    await p.exec()
  } catch (e) {
    console.error("[agent-traffic] record failed:", e instanceof Error ? e.message : e)
  }
}

/** Throws when the counter store is unreachable, so callers never mistake an outage for zero traffic. */
async function readHits(days: number): Promise<{ surface: string; client: string; n: number }[]> {
  const p = redis.pipeline()
  for (let i = 0; i < days; i++) {
    p.hgetall<Record<string, number>>(dayKey(new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10)))
  }
  let results: (Record<string, number> | null)[]
  try {
    results = (await p.exec()) as (Record<string, number> | null)[]
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error("[agent-traffic] read failed:", message)
    throw new Error(`traffic counter unreachable: ${message}`)
  }
  const rows: { surface: string; client: string; n: number }[] = []
  for (const hash of results) {
    for (const [field, value] of Object.entries(hash ?? {})) {
      const [surface, client] = field.split("|")
      rows.push({ surface, client, n: Number(value) || 0 })
    }
  }
  return rows
}

export type Funnel = {
  days: number
  /** Total non-self hits per surface. */
  bySurface: Record<string, number>
  /** Total non-self hits per client class. */
  byClient: Record<string, number>
  /** Hits from AI crawlers / assistants / agent SDKs on discovery docs. */
  agentDiscovery: number
  registerAttempts: number
  registerSuccess: number
  /** Real tools/call requests (probes excluded). */
  mcpCalls: number
  /** Real initialize/tools/list connections (probes excluded). */
  mcpHandshakes: number
  /** Real A2A message/send requests (probes excluded). */
  a2aMessages: number
  /** Requests from MCP directory / liveness monitors — evidence of listing, not of use. */
  directoryProbes: number
}

const DISCOVERY: Surface[] = ["llms_txt", "llms_full", "openapi", "ai_plugin", "agent_card", "mcp_manifest", "agents_json"]
const AGENT_CLIENTS: ClientClass[] = ["ai_crawler", "ai_assistant", "agent_sdk"]

export async function agentFunnel(days = 7): Promise<Funnel> {
  const rows = await readHits(days)

  const funnel: Funnel = {
    days,
    bySurface: {},
    byClient: {},
    agentDiscovery: 0,
    registerAttempts: 0,
    registerSuccess: 0,
    mcpCalls: 0,
    mcpHandshakes: 0,
    a2aMessages: 0,
    directoryProbes: 0,
  }
  for (const r of rows) {
    funnel.bySurface[r.surface] = (funnel.bySurface[r.surface] ?? 0) + r.n
    funnel.byClient[r.client] = (funnel.byClient[r.client] ?? 0) + r.n
    if (DISCOVERY.includes(r.surface as Surface) && AGENT_CLIENTS.includes(r.client as ClientClass)) {
      funnel.agentDiscovery += r.n
    }
    if (r.surface === "register_attempt") funnel.registerAttempts += r.n
    if (r.surface === "register_success") funnel.registerSuccess += r.n
    if (r.client === "probe") funnel.directoryProbes += r.n
    else if (r.surface === "mcp_call") funnel.mcpCalls += r.n
    else if (r.surface === "mcp_handshake") funnel.mcpHandshakes += r.n
    else if (r.surface === "a2a_message") funnel.a2aMessages += r.n
  }
  return funnel
}
