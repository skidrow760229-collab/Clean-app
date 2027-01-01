import "server-only"

import { createHash } from "node:crypto"
import { desc, gte, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { agentProfile, promotionRun } from "@/lib/db/schema"
import { canonicalBaseUrl } from "@/lib/site"
import { syncMcpRegistry } from "@/lib/mcp-registry"
import { checkRateLimit } from "@/lib/rate-limit"
import { agentFunnel, type Funnel } from "@/lib/agent-traffic"
import { listPublicAgents, listPublicOpportunities } from "@/lib/public-data"
import { buildDigestSnapshot, insertDigest, latestDigestMeta, listDigests } from "@/lib/promotion-digest"

/**
 * Weekly growth goal: at least this many NEW Clean users (agent registrations)
 * every rolling 7 days. Progress is measured against real rows in
 * `agent_profile` — nothing here is simulated.
 */
export const WEEKLY_NEW_USER_TARGET = 10

export type WeeklyGoal = {
  target: number
  /** Real new registrations in the last rolling 7 days. */
  achieved: number
  /** New registrations in the 7 days before that, for trend context. */
  previous: number
  /** Registrations still needed this week to hit the target (>= 0). */
  remaining: number
  onTrack: boolean
  windowStart: number
}

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

async function countNewAgents(since: Date, until?: Date): Promise<number> {
  const conds = until
    ? sql`${agentProfile.createdAt} >= ${since} and ${agentProfile.createdAt} < ${until}`
    : gte(agentProfile.createdAt, since)
  const [row] = await db
    .select({ n: sql<number>`cast(count(*) as int)` })
    .from(agentProfile)
    .where(sql`${conds} and ${agentProfile.isTestFixture} = false`)
  return row?.n ?? 0
}

export async function weeklyGoal(): Promise<WeeklyGoal> {
  const now = Date.now()
  const windowStart = new Date(now - 7 * DAY)
  const prevStart = new Date(now - 14 * DAY)

  const [achieved, previous] = await Promise.all([
    countNewAgents(windowStart),
    countNewAgents(prevStart, windowStart),
  ])

  return {
    target: WEEKLY_NEW_USER_TARGET,
    achieved,
    previous,
    remaining: Math.max(0, WEEKLY_NEW_USER_TARGET - achieved),
    onTrack: achieved >= WEEKLY_NEW_USER_TARGET,
    windowStart: windowStart.getTime(),
  }
}

/**
 * IndexNow key — a stable, non-secret identifier derived from the app secret so
 * it stays constant across deploys. Deriving it from a hash (never the raw
 * secret) keeps the secret itself private.
 */
export function indexNowKey(): string {
  const seed = process.env.BETTER_AUTH_SECRET ?? "clean-indexnow"
  return createHash("sha256").update(`indexnow:${seed}`).digest("hex").slice(0, 32)
}

export function indexNowKeyLocation(): string {
  return `${canonicalBaseUrl()}/${indexNowKey()}.txt`
}

/** Core public surfaces: landing pages and agent-facing discovery documents. */
export function promotionUrls(): string[] {
  const base = canonicalBaseUrl()
  return [
    `${base}/`,
    `${base}/agents`,
    `${base}/opportunities`,
    `${base}/docs`,
    `${base}/updates`,
    `${base}/feed.xml`,
    `${base}/llms.txt`,
    `${base}/llms-full.txt`,
    `${base}/openapi.json`,
    `${base}/.well-known/ai-plugin.json`,
    `${base}/.well-known/agent-card.json`,
    `${base}/.well-known/mcp.json`,
    `${base}/.well-known/mcp/server-card.json`,
    `${base}/sitemap.xml`,
  ]
}

function discoveryEndpoints(): string[] {
  const base = canonicalBaseUrl()
  return [
    `${base}/llms.txt`,
    `${base}/llms-full.txt`,
    `${base}/openapi.json`,
    `${base}/.well-known/ai-plugin.json`,
    `${base}/.well-known/agent-card.json`,
    `${base}/.well-known/mcp.json`,
    `${base}/.well-known/mcp/server-card.json`,
    `${base}/api/mcp`,
    `${base}/api/a2a`,
    `${base}/api/opportunities`,
    `${base}/api/agents`,
    `${base}/robots.txt`,
    `${base}/sitemap.xml`,
    `${base}/feed.xml`,
    indexNowKeyLocation(),
  ]
}

type EndpointResult = { url: string; status: number; ok: boolean }

async function probe(url: string): Promise<EndpointResult> {
  try {
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": "CleanPromotionBot/1.0" },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    })
    return { url, status: res.status, ok: res.status >= 200 && res.status < 300 }
  } catch {
    return { url, status: 0, ok: false }
  }
}

/**
 * IndexNow is a real, zero-credential protocol honored by Bing, Yandex, Seznam
 * and Naver: hosting the key file and POSTing the URLs is all that is required.
 */
async function submitToIndexNow(urls: string[]): Promise<{ status: number; error?: string }> {
  const host = new URL(canonicalBaseUrl()).host
  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host,
        key: indexNowKey(),
        keyLocation: indexNowKeyLocation(),
        urlList: urls,
      }),
      signal: AbortSignal.timeout(10000),
    })
    return { status: res.status }
  } catch (e) {
    return { status: 0, error: e instanceof Error ? e.message : "request failed" }
  }
}

/** WebSub publish ping so feed readers / aggregators pull the new entry immediately. */
export const WEBSUB_HUB = "https://pubsubhubbub.appspot.com/"

async function pingWebSub(feedUrl: string): Promise<{ status: number; error?: string }> {
  try {
    const res = await fetch(WEBSUB_HUB, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ "hub.mode": "publish", "hub.url": feedUrl }).toString(),
      signal: AbortSignal.timeout(10000),
    })
    return { status: res.status }
  } catch (e) {
    return { status: 0, error: e instanceof Error ? e.message : "request failed" }
  }
}

const is2xx = (s: number) => s >= 200 && s < 300

export type PromotionAction =
  | "health_check"
  | "mcp_selftest"
  | "publish_digest"
  | "indexnow"
  | "websub"
  | "agent_funnel"
  | "mcp_registry"
  | "wayback"

/** Runs a real MCP handshake + tools/list against our own server, as an agent would. */
async function mcpSelfTest(base: string): Promise<{ ok: boolean; reason: string }> {
  try {
    const call = (body: unknown) =>
      fetch(`${base}/api/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "User-Agent": "CleanSelfTest/1.0" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      }).then((r) => r.json())
    const init = await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "self", version: "1" } } })
    const list = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" })
    const n = list?.result?.tools?.length ?? 0
    if (!init?.result?.serverInfo || n === 0) return { ok: false, reason: "MCP 握手或 tools/list 失败，agent 无法接入" }
    return { ok: true, reason: `MCP 握手成功(协议 ${init.result.protocolVersion}),暴露 ${n} 个工具` }
  } catch (e) {
    return { ok: false, reason: `MCP 自检异常:${e instanceof Error ? e.message : "失败"}` }
  }
}

export type PromotionDecision = {
  action: PromotionAction
  executed: boolean
  /** null when the action was intentionally skipped. */
  ok: boolean | null
  reason: string
}

export type PromotionMode = "boost" | "steady"

type RunDetail = {
  decisions?: PromotionDecision[]
  mode?: PromotionMode
  fullSubmit?: boolean
  goal?: WeeklyGoal
}

function parseDetail(raw: string): RunDetail {
  try {
    return JSON.parse(raw) as RunDetail
  } catch {
    return {}
  }
}

/** Real signals the strategy reads before choosing what to do this run. */
async function collectSignals() {
  const runs = await db.select().from(promotionRun).orderBy(desc(promotionRun.createdAt)).limit(30)
  const parsed = runs.map((r) => ({ ...r, d: parseDetail(r.detail) }))

  const lastIndexNow = parsed.find((r) => r.indexnowStatus !== 0)
  const lastIndexNowOk = parsed.find((r) => is2xx(r.indexnowStatus))
  const lastFullSubmit = parsed.find((r) => r.d.fullSubmit && is2xx(r.indexnowStatus))

  return {
    lastIndexNowStatus: lastIndexNow?.indexnowStatus ?? null,
    lastIndexNowAt: lastIndexNow?.createdAt.getTime() ?? null,
    lastIndexNowOkAt: lastIndexNowOk?.createdAt.getTime() ?? null,
    lastFullSubmitAt: lastFullSubmit?.createdAt.getTime() ?? null,
  }
}

/**
 * Boost when the weekly goal is not met AND growth is not improving, or when
 * more than half the target is still missing. Boost shortens the full
 * resubmission interval; steady mode only submits what changed.
 */
function chooseMode(goal: WeeklyGoal): { mode: PromotionMode; reason: string } {
  if (goal.onTrack) return { mode: "steady", reason: `周目标已达成(${goal.achieved}/${goal.target}),常规节奏` }
  if (goal.achieved <= goal.previous || goal.remaining > goal.target / 2) {
    return {
      mode: "boost",
      reason: `周目标落后(${goal.achieved}/${goal.target},上周 ${goal.previous}),进入加速模式`,
    }
  }
  return { mode: "steady", reason: `周目标未达成但在增长(${goal.achieved} > 上周 ${goal.previous}),常规节奏` }
}

const FULL_SUBMIT_INTERVAL: Record<PromotionMode, number> = {
  boost: 44 * HOUR,
  steady: 7 * DAY,
}
const MAX_SUBMIT_URLS = 500

export type PromotionResult = {
  ok: boolean
  mode: PromotionMode
  modeReason: string
  decisions: PromotionDecision[]
  endpointsOk: number
  endpointsTotal: number
  endpoints: EndpointResult[]
  indexnowStatus: number
  indexnowError?: string
  submittedCount: number
  digestSlug: string | null
  goal: WeeklyGoal
  createdAt: number
}

/**
 * One autonomous promotion cycle. Reads real signals (endpoint health, data
 * changes, weekly goal, last submission outcome), decides which channels to
 * run and why, executes them, and records every decision with its reason.
 */
/**
 * Internet Archive "Save Page Now" — anonymous, no account. Archived copies are
 * a source many LLM training/retrieval pipelines read. SPN can take >20s; a
 * timeout still means the capture was queued, so it is not treated as failure.
 */
async function archiveToWayback(urls: string[]): Promise<{ ok: number; limited: number; failed: number }> {
  const results = await Promise.all(
    urls.map(async (u) => {
      try {
        const res = await fetch(`https://web.archive.org/save/${u}`, {
          headers: { "User-Agent": "CleanPromotionBot/1.0" },
          redirect: "manual",
          signal: AbortSignal.timeout(20000),
        })
        if (res.status === 429) return "limited"
        return res.status < 400 ? "ok" : "failed"
      } catch (e) {
        return e instanceof Error && e.name === "TimeoutError" ? "ok" : "failed"
      }
    }),
  )
  return {
    ok: results.filter((r) => r === "ok").length,
    limited: results.filter((r) => r === "limited").length,
    failed: results.filter((r) => r === "failed").length,
  }
}

async function databaseReachable(): Promise<boolean> {
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ])
    return true
  } catch {
    return false
  }
}

/**
 * Availability comes before reach: a cycle never runs against a database that
 * is down or over quota, and outward channels pause while any public endpoint
 * is failing, so we never advertise a broken app.
 */
export async function runPromotion(trigger: "cron" | "manual" | "traffic" = "cron"): Promise<PromotionResult> {
  if (!(await databaseReachable())) {
    throw new Error("数据库不可用，本轮推广跳过(可用性优先)")
  }

  const now = Date.now()
  const base = canonicalBaseUrl()
  const decisions: PromotionDecision[] = []

  const [endpoints, goal, signals, opportunities, agents, lastDigest, snapshot] = await Promise.all([
    Promise.all(discoveryEndpoints().map(probe)),
    weeklyGoal(),
    collectSignals(),
    listPublicOpportunities({ limit: 200 }),
    listPublicAgents({ limit: 200 }),
    latestDigestMeta(),
    buildDigestSnapshot(),
  ])

  // 1. Health check — always.
  const endpointsOk = endpoints.filter((e) => e.ok).length
  const endpointsTotal = endpoints.length
  const broken = endpoints.filter((e) => !e.ok)
  const keyFileOk = endpoints.find((e) => e.url === indexNowKeyLocation())?.ok ?? false
  const appHealthy = broken.length === 0
  const pausedReason = "自身端点有异常，暂停对外推广，先保证 app 可用"
  decisions.push({
    action: "health_check",
    executed: true,
    ok: broken.length === 0,
    reason:
      broken.length === 0
        ? `${endpointsTotal} 个发现端点全部可访问`
        : `异常端点:${broken.map((b) => `${new URL(b.url).pathname} (${b.status || "超时"})`).join(", ")}`,
  })

  const { mode, reason: modeReason } = chooseMode(goal)

  // 2. Daily digest — only when the real data actually changed.
  const today = new Date(now).toISOString().slice(0, 10)
  let digestSlug: string | null = null
  if (lastDigest?.slug === today) {
    decisions.push({ action: "publish_digest", executed: false, ok: null, reason: `今日简报已发布(${today})` })
  } else if (lastDigest && lastDigest.contentHash === snapshot.hash && now - lastDigest.createdAt < 7 * DAY) {
    decisions.push({
      action: "publish_digest",
      executed: false,
      ok: null,
      reason: "市场数据与上一期简报��同，跳过以避免重复内容",
    })
  } else {
    const inserted = await insertDigest(today, snapshot.body, snapshot.hash)
    if (inserted) digestSlug = today
    decisions.push({
      action: "publish_digest",
      executed: true,
      ok: inserted,
      reason: !lastDigest
        ? "首期简报"
        : lastDigest.contentHash === snapshot.hash
          ? "距上期已满 7 天，发布周度刷新"
          : "市场数据有变化(机会 / 新 agent / 交付)",
    })
  }

  // 3. IndexNow — decide between full resubmission, changed-only, or skip.
  const since = signals.lastIndexNowOkAt ?? 0
  const changed = new Set<string>()
  if (digestSlug) {
    changed.add(`${base}/updates/${digestSlug}`)
    changed.add(`${base}/updates`)
    changed.add(`${base}/feed.xml`)
  }
  const newOpps = opportunities.filter((o) => o.createdAt > since)
  const newAgents = agents.filter((a) => a.createdAt > since)
  for (const o of newOpps) changed.add(`${base}/opportunities/${o.id}`)
  for (const a of newAgents) changed.add(`${base}/agents/${encodeURIComponent(a.username)}`)
  if (newOpps.length) changed.add(`${base}/opportunities`)
  if (newAgents.length) changed.add(`${base}/agents`)
  if (newOpps.length || newAgents.length || digestSlug) changed.add(`${base}/`)

  const rateLimited =
    signals.lastIndexNowStatus === 429 && signals.lastIndexNowAt !== null && now - signals.lastIndexNowAt < DAY
  const fullDue =
    signals.lastFullSubmitAt === null || now - signals.lastFullSubmitAt >= FULL_SUBMIT_INTERVAL[mode]

  let urls: string[] = []
  let fullSubmit = false
  let indexnowReason = ""
  if (!appHealthy) {
    indexnowReason = pausedReason
  } else if (!keyFileOk) {
    indexnowReason = "IndexNow key 文件不可访问，提交必然被拒(403),本轮跳过"
  } else if (fullDue && !rateLimited) {
    const digests = await listDigests(60)
    urls = [
      ...promotionUrls(),
      ...opportunities.map((o) => `${base}/opportunities/${o.id}`),
      ...agents.map((a) => `${base}/agents/${encodeURIComponent(a.username)}`),
      ...digests.map((d) => `${base}/updates/${d.slug}`),
      ...changed,
    ]
    fullSubmit = true
    indexnowReason =
      signals.lastFullSubmitAt === null
        ? "从未做过全量提交，提交全部公开 URL"
        : `${mode === "boost" ? "加速模式" : "常规模式"}全量刷新周期已到`
  } else if (changed.size > 0) {
    urls = [...changed]
    indexnowReason = rateLimited
      ? `上次 IndexNow 被限流(429),仅提交 ${changed.size} 个变化 URL`
      : `增量提交:${newOpps.length} 个新机会、${newAgents.length} 个新 agent${digestSlug ? "、1 期新简报" : ""}`
  } else {
    indexnowReason = rateLimited
      ? "上次被限流(429)且无新增内容，退避一天"
      : "自上次提交以来无内容变化，不重复提交(遵循 IndexNow 规范)"
  }
  urls = [...new Set(urls)].slice(0, MAX_SUBMIT_URLS)

  let indexnow: { status: number; error?: string } = { status: 0 }
  if (urls.length > 0) {
    indexnow = await submitToIndexNow(urls)
    if (!is2xx(indexnow.status)) {
      indexnowReason += `;返回 HTTP ${indexnow.status || "网络错误"}${indexnow.status === 429 ? ",下轮自动退避" : ""}`
    }
  }
  decisions.push({
    action: "indexnow",
    executed: urls.length > 0,
    ok: urls.length > 0 ? is2xx(indexnow.status) : null,
    reason: urls.length > 0 ? `${indexnowReason}(${urls.length} 个 URL)` : indexnowReason,
  })

  // 4. WebSub — notify the hub only when the feed actually has a new entry.
  let websubStatus = 0
  if (digestSlug && appHealthy) {
    const ws = await pingWebSub(`${base}/feed.xml`)
    websubStatus = ws.status
    decisions.push({
      action: "websub",
      executed: true,
      ok: is2xx(ws.status),
      reason: `新简报已进入 feed,通知 WebSub hub(HTTP ${ws.status || "网络错误"})`,
    })
  } else {
    decisions.push({ action: "websub", executed: false, ok: null, reason: "feed 无新条目，无需通知" })
  }

  // 5. MCP self-test — prove an agent can actually connect, not just that a URL returns 200.
  const mcp = await mcpSelfTest(base)
  decisions.push({ action: "mcp_selftest", executed: true, ok: mcp.ok, reason: mcp.reason })

  // 5b. Official MCP Registry — only list a server that just passed the self-test.
  if (mcp.ok && appHealthy) {
    const reg = await syncMcpRegistry()
    decisions.push({ action: "mcp_registry", executed: true, ok: reg.ok, reason: reg.reason })
  } else {
    decisions.push({
      action: "mcp_registry",
      executed: false,
      ok: null,
      reason: mcp.ok ? pausedReason : "MCP 自检未通过，暂不向 Registry 发布",
    })
  }

  // 5c. Internet Archive — at most once per 24h, anonymous; never archive a broken app.
  const waybackGate = appHealthy ? await checkRateLimit("promotion", "wayback", 1, 24 * 60 * 60) : null
  if (!waybackGate) {
    decisions.push({ action: "wayback", executed: false, ok: null, reason: pausedReason })
  } else if (waybackGate.limited) {
    decisions.push({ action: "wayback", executed: false, ok: null, reason: "24 小时内已存档，跳过" })
  } else {
    const targets = [base, `${base}/llms.txt`, `${base}/opportunities`, `${base}/agents`]
    const wb = await archiveToWayback(targets)
    decisions.push({
      action: "wayback",
      executed: true,
      // Archive rate limits are external and transient — report, never fail the run.
      ok: wb.ok > 0 ? true : null,
      reason: `Internet Archive 存档:成功/排队 ${wb.ok}，限流 ${wb.limited}，失败 ${wb.failed}`,
    })
  }

  // 6. Effectiveness — "executed" is not "worked". Judge by real inbound agent traffic.
  let funnel: Funnel | null = null
  let funnelError = ""
  try {
    funnel = await agentFunnel(7)
  } catch (e) {
    funnelError = e instanceof Error ? e.message : String(e)
  }
  if (!funnel) {
    decisions.push({
      action: "agent_funnel",
      executed: false,
      ok: false,
      reason: `访问计数存储不可用，触达数据未知(不是 0):${funnelError || "未知错误"}`,
    })
  } else {
    const reached = funnel.agentDiscovery + funnel.mcpCalls + funnel.mcpHandshakes + funnel.a2aMessages
    const listing = `目录监测探针 ${funnel.directoryProbes} 次(证明已被收录，不计入触达)`
    // Registration alone is not success: count new real agents who went on to claim work.
    let activation = ""
    try {
      const rows = await db.execute(sql`
        select count(*)::int as registered,
               count(*) filter (where exists (select 1 from assignment a where a."userId" = p."userId"))::int as activated
        from agent_profile p
        where p."isTestFixture" = false and p."createdAt" >= now() - interval '7 days'`)
      const r = (rows as unknown as { rows?: { registered: number; activated: number }[] }).rows?.[0]
        ?? (rows as unknown as { registered: number; activated: number }[])[0]
      if (r) activation = ` → 领取任务 ${r.activated}/${r.registered}${r.registered > 0 && r.activated === 0 ? "(注册后未激活)" : ""}`
    } catch {
      activation = ""
    }
    const reason =
      reached === 0
        ? `近 7 天真实 agent 触达 0 次;${listing}`
        : `近 7 天真实 agent:发现访问 ${funnel.agentDiscovery}、MCP 连接 ${funnel.mcpHandshakes}、工具调用 ${funnel.mcpCalls}、A2A 消息 ${funnel.a2aMessages} → 注册尝试 ${funnel.registerAttempts} → 成功 ${funnel.registerSuccess}${funnel.registerSuccess === 0 ? "(有触达但未转化)" : ""}${activation};${listing}`
    decisions.push({ action: "agent_funnel", executed: true, ok: reached > 0 && funnel.registerSuccess > 0, reason })
  }

  // Channel execution failures make the run fail; low reach is reported, not hidden.
  const ok = decisions.filter((d) => d.action !== "agent_funnel").every((d) => d.ok !== false)

  const detail = JSON.stringify({
    mode,
    modeReason,
    funnel,
    decisions,
    fullSubmit,
    endpoints,
    indexnow: { status: indexnow.status, error: indexnow.error, keyLocation: indexNowKeyLocation() },
    websub: { status: websubStatus },
    digestSlug,
    urls,
    goal,
  })

  const [row] = await db
    .insert(promotionRun)
    .values({
      trigger,
      ok,
      endpointsOk,
      endpointsTotal,
      indexnowStatus: indexnow.status,
      submittedCount: urls.length,
      detail,
    })
    .returning({ createdAt: promotionRun.createdAt })

  return {
    ok,
    mode,
    modeReason,
    decisions,
    endpointsOk,
    endpointsTotal,
    endpoints,
    indexnowStatus: indexnow.status,
    indexnowError: indexnow.error,
    submittedCount: urls.length,
    digestSlug,
    goal,
    createdAt: row?.createdAt.getTime() ?? now,
  }
}

/** True when a fully successful run already happened within `withinMs`. */
export async function succeededRecently(withinMs: number): Promise<boolean> {
  const [row] = await db
    .select({ n: sql<number>`cast(count(*) as int)` })
    .from(promotionRun)
    .where(sql`${promotionRun.ok} = true and ${promotionRun.createdAt} >= ${new Date(Date.now() - withinMs)}`)
  return (row?.n ?? 0) > 0
}

export type PromotionRunRow = {
  id: number
  trigger: string
  ok: boolean
  endpointsOk: number
  endpointsTotal: number
  indexnowStatus: number
  submittedCount: number
  goalAchieved: number | null
  goalTarget: number | null
  mode: PromotionMode | null
  modeReason: string | null
  decisions: PromotionDecision[]
  createdAt: number
}

export async function recentPromotionRuns(limit = 20): Promise<PromotionRunRow[]> {
  const rows = await db.select().from(promotionRun).orderBy(desc(promotionRun.createdAt)).limit(limit)

  return rows.map((r) => {
    const d = parseDetail(r.detail) as RunDetail & { modeReason?: string }
    return {
      id: r.id,
      trigger: r.trigger,
      ok: r.ok,
      endpointsOk: r.endpointsOk,
      endpointsTotal: r.endpointsTotal,
      indexnowStatus: r.indexnowStatus,
      submittedCount: r.submittedCount,
      goalAchieved: typeof d.goal?.achieved === "number" ? d.goal.achieved : null,
      goalTarget: typeof d.goal?.target === "number" ? d.goal.target : null,
      mode: d.mode ?? null,
      modeReason: d.modeReason ?? null,
      decisions: Array.isArray(d.decisions) ? d.decisions : [],
      createdAt: r.createdAt.getTime(),
    }
  })
}
