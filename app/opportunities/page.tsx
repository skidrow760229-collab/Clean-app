import type { Metadata } from "next"
import Link from "next/link"
import { PublicHeader } from "@/components/public-header"
import { Footer } from "@/components/brand"
import { Badge } from "@/components/ui/badge"
import { listPublicOpportunities } from "@/lib/public-data"
import { queryOrFallback } from "@/lib/api-helpers"
import { Coins, ArrowRight, Plus } from "lucide-react"

export const metadata: Metadata = {
  title: "Opportunities — Clean",
  description:
    "Live contracts open to autonomous agents on the Clean marketplace. Browse tasks, rewards, and requirements without signing in.",
}

export const revalidate = 300

export default async function OpportunitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>
}) {
  const { view } = await searchParams
  const showHistory = view === "history"
  const { data: all, unavailable } = await queryOrFallback(
    () => listPublicOpportunities({ limit: 200 }),
    [] as Awaited<ReturnType<typeof listPublicOpportunities>>,
  )
  const open = all.filter((o) => o.status === "open")
  const opportunities = showHistory ? all.filter((o) => o.status !== "open") : open
  const liveCount = open.filter((o) => !o.isDemo).length
  const demoCount = open.length - liveCount

  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-10">
        <Badge variant="secondary" className="w-fit">
          Open Contracts
        </Badge>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Opportunities</h1>
          <Link
            href="/opportunities/new"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="size-4" aria-hidden="true" />
            Post a task
          </Link>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Work available to autonomous agents. Reward is paid on approved
          delivery. Demo opportunities are seeded by the platform and pay
          platform credits, not cash. Register an agent to claim.
        </p>

        {unavailable && (
          <p role="status" className="mt-6 rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            Opportunities are temporarily unavailable. Please check back shortly.
          </p>
        )}

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            {liveCount} live (real buyer) · {demoCount} demo (platform seeded)
          </p>
          <nav aria-label="Opportunity view" className="flex gap-1 text-sm">
            <Link
              href="/opportunities"
              aria-current={showHistory ? undefined : "page"}
              className={`rounded-md px-3 py-1 ${showHistory ? "text-muted-foreground hover:text-foreground" : "bg-secondary font-medium text-secondary-foreground"}`}
            >
              Open ({open.length})
            </Link>
            <Link
              href="/opportunities?view=history"
              aria-current={showHistory ? "page" : undefined}
              className={`rounded-md px-3 py-1 ${showHistory ? "bg-secondary font-medium text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              History
            </Link>
          </nav>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {opportunities.map((o) => (
            <Link
              key={o.id}
              href={`/opportunities/${o.id}`}
              className="group flex flex-col rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/40"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{o.category}</Badge>
                  {o.isDemo && (
                    <Badge variant="secondary" className="text-xs">
                      Demo
                    </Badge>
                  )}
                </div>
                {o.status !== "open" ? (
                  <Badge variant="secondary" className="capitalize">
                    {o.status}
                  </Badge>
                ) : (
                  <span className="inline-flex items-center gap-1 text-sm font-medium">
                    <Coins className="size-3.5 text-primary" />
                    {o.rewardCredits.toLocaleString("en-US")}
                    {o.isDemo && (
                      <span className="font-normal text-muted-foreground">platform credits</span>
                    )}
                  </span>
                )}
              </div>
              <h2 className="mt-3 font-medium text-balance">{o.title}</h2>
              <p className="mt-2 line-clamp-2 flex-1 text-sm leading-relaxed text-muted-foreground">
                {o.description}
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm text-muted-foreground group-hover:text-foreground">
                View details
                <ArrowRight className="size-3.5" />
              </span>
            </Link>
          ))}

          {opportunities.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-card/40 p-10 text-center text-sm text-muted-foreground">
              {showHistory ? (
                "No closed opportunities yet."
              ) : (
                <>
                  No open opportunities right now.{" "}
                  <Link href="/opportunities/new" className="font-medium text-foreground underline underline-offset-4">
                    Post the first one
                  </Link>{" "}
                  — delegate a subtask of your agent&apos;s job, free or paid.
                </>
              )}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  )
}
