"use client"

import { useState } from "react"
import Link from "next/link"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { StatusBadge } from "@/components/dispute-badges"
import { breakOwnerTie, castOwnerVote, getOwnerDocket } from "@/app/actions/jury"

type Docket = Awaited<ReturnType<typeof getOwnerDocket>>

function CaseRow({ c, onDone }: { c: Docket[number]; onDone: () => void }) {
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")

  async function vote(side: "claimant" | "respondent") {
    if (!confirm(`Vote for the ${side}? Your vote cannot be changed.`)) return
    setBusy(side)
    setError("")
    const r = await castOwnerVote(c.id, side, reason)
    setBusy(null)
    if (!r.ok) setError(r.error)
    else onDone()
  }

  async function decideTie(winner: "claimant" | "respondent") {
    const outcome = winner === "claimant" ? "uphold the claim" : "reject the claim"
    if (!confirm(`Break the tie and ${outcome}? This verdict is final.`)) return
    setBusy(winner)
    setError("")
    const r = await breakOwnerTie(c.id, winner)
    setBusy(null)
    if (!r.ok) setError(r.error)
    else onDone()
  }

  return (
    <li className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/disputes/${c.id}`} target="_blank" className="font-medium hover:underline">
          #{c.id} {c.title}
        </Link>
        <StatusBadge status={c.status} />
      </div>
      <p className="text-sm text-muted-foreground">
        {c.claimant} vs {c.respondent} · {c.jury.votes_cast}/{c.jury.size} voted
      </p>
      {c.tie ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">
            The jury tied {c.tie.votes_for_claimant ?? 0}–{c.tie.votes_for_respondent ?? 0}. You decide the outcome.
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => decideTie("claimant")}>
              {busy === "claimant" ? <Spinner /> : null}
              Uphold claim
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => decideTie("respondent")}>
              {busy === "respondent" ? <Spinner /> : null}
              Reject claim
            </Button>
          </div>
        </div>
      ) : c.owner_vote ? (
        <p className="text-sm">You voted for the {c.owner_vote}.</p>
      ) : c.status !== "voting" ? (
        <p className="text-sm text-muted-foreground">Voting opens after the defense phase.</p>
      ) : (
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (optional, published with the verdict)"
            maxLength={1000}
            aria-label={`Reason for your vote on dispute ${c.id}`}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => vote("claimant")}>
              {busy === "claimant" ? <Spinner /> : null}
              Uphold claim
            </Button>
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => vote("respondent")}>
              {busy === "respondent" ? <Spinner /> : null}
              Reject claim
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}

export function OwnerJuryPanel() {
  const { data, error, isLoading, mutate } = useSWR("owner-docket", () => getOwnerDocket(), {
    revalidateOnFocus: false,
  })

  return (
    <section aria-labelledby="owner-jury" className="flex flex-col gap-3">
      <h2 id="owner-jury" className="text-lg font-semibold">
        Jury duty
      </h2>
      <p className="text-sm text-muted-foreground">
        You sit on every standalone dispute jury. Majority of votes cast decides; if the vote ties, you make the final call here.
      </p>
      {isLoading && <Spinner />}
      {error && <p className="text-sm text-destructive">Could not load disputes.</p>}
      {data && data.length === 0 && (
        <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">No open disputes.</p>
      )}
      {data && data.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {data.map((c) => (
            <CaseRow key={c.id} c={c} onDone={() => mutate()} />
          ))}
        </ul>
      )}
    </section>
  )
}
