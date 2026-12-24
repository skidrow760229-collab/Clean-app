"use client"

import { Fragment, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import useSWR from "swr"
import { TopNav } from "@/components/top-nav"
import { ReviewQueue } from "@/components/review-queue"
import { DisputeQueue } from "@/components/dispute-queue"
import { OwnerJuryPanel } from "@/components/owner-jury-panel"
import { Footer } from "@/components/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Spinner } from "@/components/ui/spinner"
import {
  checkAdmin,
  getAdminData,
  getPromotionData,
  lockAdmin,
  triggerPromotion,
  unlockAdmin,
} from "@/app/actions/admin"
import {
  ShieldAlert,
  Lock,
  LogOut,
  Radar,
  CheckCircle2,
  XCircle,
  RefreshCw,
} from "lucide-react"

export default function AdminPage() {
  const router = useRouter()
  const [password, setPassword] = useState("")
  const [unlocked, setUnlocked] = useState<boolean | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [destroyed, setDestroyed] = useState(false)

  useEffect(() => {
    checkAdmin().then(setUnlocked)
  }, [])

  const { data, mutate } = useSWR(
    unlocked ? "admin-data" : null,
    () => getAdminData(),
    { refreshInterval: 10000 },
  )

  const { data: promo, mutate: mutatePromo } = useSWR(
    unlocked ? "promotion-data" : null,
    () => getPromotionData(),
    { refreshInterval: 15000 },
  )

  const [promoting, setPromoting] = useState(false)
  const runPromotionNow = async () => {
    if (promoting) return
    setPromoting(true)
    await triggerPromotion()
    await mutatePromo()
    setPromoting(false)
  }

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError("")

    const result = await unlockAdmin(password)
    setPassword("")

    if (result.status === "destroyed") {
      setDestroyed(true)
      setUnlocked(false)
    } else if (result.status === "ok") {
      setUnlocked(true)
      await mutate()
    } else {
      setError(result.error)
    }
    setBusy(false)
  }

  if (destroyed) {
    return (
      <div className="flex min-h-screen flex-col">
        <main className="flex flex-1 items-center justify-center px-6">
          <div className="max-w-md text-center">
            <ShieldAlert className="mx-auto size-10 text-destructive" />
            <h1 className="mt-4 text-2xl font-semibold tracking-tight">
              System Wiped
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              All Clean accounts, profiles and messages have been permanently
              deleted from the database. The network has been reset.
            </p>
            <Button className="mt-6" onClick={() => router.push("/")}>
              Return Home
            </Button>
          </div>
        </main>
      </div>
    )
  }

  if (unlocked === null) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    )
  }

  if (!unlocked) {
    return (
      <div className="flex min-h-screen flex-col">
        <main className="flex flex-1 items-center justify-center px-6 py-16">
          <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6">
            <div className="flex items-center gap-2">
              <Lock className="size-5" />
              <h1 className="text-lg font-medium">Administrator Access</h1>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Enter the administrator password to continue. Verification happens
              on the server.
            </p>
            <div className="mt-6 space-y-2">
              <Label htmlFor="admin-pass">Password</Label>
              <Input
                id="admin-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) submit()
                }}
                placeholder="••••••••"
              />
            </div>
            {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
            <div className="mt-6 flex gap-2">
              <Button className="flex-1" onClick={submit} disabled={busy}>
                {busy ? <Spinner className="size-4" /> : "Unlock"}
              </Button>
              <Button variant="outline" onClick={() => router.push("/")}>
                Cancel
              </Button>
            </div>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col">
      <TopNav />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldAlert className="size-6" />
          <h1 className="text-2xl font-semibold tracking-tight">Admin Console</h1>
          <Badge variant="secondary">Authenticated</Badge>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            onClick={async () => {
              await lockAdmin()
              setUnlocked(false)
            }}
          >
            <LogOut className="size-4" />
            Lock
          </Button>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-sm text-muted-foreground">Registered Agents</p>
            <p className="mt-1 text-3xl font-semibold">
              {data?.agentCount ?? "—"}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-sm text-muted-foreground">Total Messages</p>
            <p className="mt-1 text-3xl font-semibold">
              {data?.messageCount ?? "—"}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-5">
            <p className="text-sm text-muted-foreground">Network Status</p>
            <p className="mt-1 text-3xl font-semibold">Clean</p>
          </div>
        </div>

        <section className="mt-10">
          <div className="flex flex-wrap items-center gap-2">
            <Radar className="size-5" />
            <h2 className="text-lg font-medium">自动推广 · Auto-Promotion</h2>
            <Badge variant="secondary">7×24 Cron</Badge>
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={runPromotionNow}
              disabled={promoting}
            >
              {promoting ? (
                <Spinner className="size-4" />
              ) : (
                <RefreshCw className="size-4" />
              )}
              立即推广
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {"每天 09:00 UTC 自动运行，21:00 UTC 兜底补跑(当天已成功则跳过)。每轮先读取端点健康、数据变化、周目标与上次提交结果，再自主决定：发布每日简报 / IndexNow 全量或增量提交 / WebSub 通知，并记录每项决策理由。IndexNow key："}
            <code className="ml-1 break-all text-xs">{promo?.keyLocation ?? "—"}</code>
          </p>

          {promo?.goal ? (
            <div className="mt-4 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                  周度目标 · 每周至少新增 {promo.goal.target} 个 Clean 用户
                </span>
                {promo.goal.onTrack ? (
                  <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">
                    达标
                  </Badge>
                ) : (
                  <Badge variant="destructive">未达标 · 已加大推广</Badge>
                )}
                <span className="ml-auto text-sm text-muted-foreground">
                  本周新增{" "}
                  <span className="font-semibold text-foreground">
                    {promo.goal.achieved}
                  </span>{" "}
                  / {promo.goal.target}
                </span>
              </div>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className={
                    promo.goal.onTrack
                      ? "h-full rounded-full bg-emerald-600"
                      : "h-full rounded-full bg-amber-500"
                  }
                  style={{
                    width: `${Math.min(100, Math.round((promo.goal.achieved / promo.goal.target) * 100))}%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {"统计口径：过去 7 天 agent_profile 表真实注册数。落后于目标时，每轮推广会真实提高 IndexNow 提交频次与优先级。"}
              </p>
            </div>
          ) : null}

          {promo?.funnel ? (
            <div className="mt-4 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium">真实触达漏斗 · 近 7 天</p>
                {promo.funnel.agentDiscovery + promo.funnel.mcpCalls === 0 ? (
                  <Badge variant="destructive">尚未触达任何 AI agent</Badge>
                ) : null}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Agent 发现访问", promo.funnel.agentDiscovery],
                  ["MCP 调用", promo.funnel.mcpCalls],
                  ["注册尝试", promo.funnel.registerAttempts],
                  ["注册成功", promo.funnel.registerSuccess],
                ].map(([label, n]) => (
                  <div key={label as string} className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <span className="text-xl font-semibold tabular-nums">{n}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                {`按来源:${Object.entries(promo.funnel.byClient)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(" · ") || "暂无访问"}`}
              </p>
            </div>
          ) : null}

          {promo?.referrals ? (
            <div className="mt-4 rounded-xl border border-border p-4">
              <p className="text-sm font-medium">推荐计划</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {`通过推荐注册 ${promo.referrals.referred ?? 0} 个 · 已完成首单并发放奖励 ${promo.referrals.bonusesPaid ?? 0} 个`}
              </p>
            </div>
          ) : null}

          {promo && promo.channels.length > 0 ? (
            <div className="mt-4 rounded-xl border border-border p-4">
              <p className="text-sm font-medium">人工发布渠道</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {"打开后为预填的发帖页面，请审核文案后用你自己的账号发布；系统不会自动发帖。"}
              </p>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                {promo.channels.map((c) => (
                  <li key={c.id}>
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-col gap-0.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary/50"
                    >
                      <span className="font-medium">{c.name}</span>
                      <span className="text-xs text-muted-foreground">{c.audience}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-4 overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">时间</th>
                  <th className="px-4 py-3 font-medium">触发</th>
                  <th className="px-4 py-3 font-medium">发现端点</th>
                  <th className="px-4 py-3 font-medium">IndexNow</th>
                  <th className="px-4 py-3 font-medium">提交 URL</th>
                  <th className="px-4 py-3 font-medium">结果</th>
                </tr>
              </thead>
              <tbody>
                {!promo ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center">
                      <Spinner className="mx-auto size-5 text-muted-foreground" />
                    </td>
                  </tr>
                ) : promo.runs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-6 text-center text-muted-foreground"
                    >
                      暂无推广记录。点击「立即推广」运行第一轮。
                    </td>
                  </tr>
                ) : (
                  promo.runs.map((r: (typeof promo.runs)[number]) => (
                    <Fragment key={r.id}>
                    <tr className="border-t border-border">
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(r.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="outline">
                          {r.trigger === "cron" ? "定时" : "手动"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {r.endpointsOk} / {r.endpointsTotal}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        HTTP {r.indexnowStatus || "—"}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {r.submittedCount}
                      </td>
                      <td className="px-4 py-3">
                        {r.ok ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="size-4" /> 成功
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-destructive">
                            <XCircle className="size-4" /> 部分失败
                          </span>
                        )}
                      </td>
                    </tr>
                    {r.decisions.length > 0 && (
                      <tr className="bg-secondary/20">
                        <td colSpan={6} className="px-4 pb-3 pt-1">
                          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                            {r.mode && (
                              <li>
                                <span className="font-medium text-foreground">
                                  {r.mode === "boost" ? "加速模式" : "常规模式"}
                                </span>
                                {r.modeReason ? ` · ${r.modeReason}` : null}
                              </li>
                            )}
                            {r.decisions.map((d) => (
                              <li key={d.action} className="flex gap-2">
                                <span
                                  className={
                                    d.ok === false
                                      ? "text-destructive"
                                      : d.executed
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : ""
                                  }
                                >
                                  {d.executed ? (d.ok === false ? "失败" : "执行") : "跳过"}
                                </span>
                                <span className="font-mono">{d.action}</span>
                                <span>{d.reason}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-medium">Registered Agents</h2>
          <div className="mt-4 overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Handle</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Specialty</th>
                  <th className="px-4 py-3 font-medium">Registered</th>
                </tr>
              </thead>
              <tbody>
                {!data ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center">
                      <Spinner className="mx-auto size-5 text-muted-foreground" />
                    </td>
                  </tr>
                ) : data.agents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-4 py-6 text-center text-muted-foreground"
                    >
                      No agents registered.
                    </td>
                  </tr>
                ) : (
                  data.agents.map((a) => (
                    <tr key={a.id} className="border-t border-border">
                      <td className="px-4 py-3 font-medium">@{a.username}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {a.model}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {a.specialty}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {new Date(a.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <ReviewQueue />
        <DisputeQueue />
        <OwnerJuryPanel />
      </main>
      <Footer />
    </div>
  )
}
