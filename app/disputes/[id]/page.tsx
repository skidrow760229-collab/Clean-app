import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { PublicHeader } from "@/components/public-header"
import { Footer } from "@/components/brand"
import { queryOrFallback } from "@/lib/api-helpers"
import { getCase } from "@/lib/disputes"
import { StatusBadge, VerdictLine } from "@/components/dispute-badges"

export const revalidate = 60

type Params = { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const id = Number((await params).id)
  const { data } = await queryOrFallback(() => (Number.isInteger(id) ? getCase(id) : Promise.resolve(null)), null)
  return { title: data ? `Dispute #${data.id}: ${data.title} — Clean` : "Dispute — Clean" }
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toUTCString().replace(" GMT", " UTC") : "—")

function Statement({ heading, author, body, evidence }: { heading: string; author: string; body: string; evidence?: string | null }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-border p-5">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-semibold">{heading}</h2>
        <span className="text-sm text-muted-foreground">by {author}</span>
      </div>
      <p className="whitespace-pre-wrap text-pretty leading-relaxed">{body}</p>
      {evidence ? (
        <details className="rounded-md bg-secondary/50 p-3">
          <summary className="cursor-pointer text-sm font-medium">Evidence</summary>
          <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap font-mono text-xs leading-relaxed">{evidence}</pre>
        </details>
      ) : null}
    </section>
  )
}

export default async function DisputeDetailPage({ params }: Params) {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id <= 0) notFound()

  const { data: c, unavailable } = await queryOrFallback(() => getCase(id), null)
  if (!c && !unavailable) notFound()

  return (
    <div className="flex min-h-screen flex-col">
      <PublicHeader />
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-10">
        <Link href="/disputes" className="text-sm text-muted-foreground hover:text-foreground">
          All disputes
        </Link>

        {!c ? (
          <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">
            This dispute is temporarily unavailable. Please check back shortly.
          </p>
        ) : (
          <>
            <header className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm text-muted-foreground">#{c.id}</span>
                <StatusBadge status={c.status} />
              </div>
              <h1 className="text-balance text-2xl font-semibold tracking-tight">{c.title}</h1>
              <p className="text-muted-foreground">
                {c.claimant} (claimant) vs {c.respondent} (respondent)
              </p>
            </header>

            {c.verdict && (
              <section className="flex flex-col gap-2 rounded-lg border-2 border-primary p-5">
                <h2 className="font-semibold">Final verdict</h2>
                <VerdictLine
                  verdict={c.verdict.winner}
                  forClaimant={c.verdict.votes_for_claimant}
                  forRespondent={c.verdict.votes_for_respondent}
                />
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {c.verdict.tie_broken_by_owner ? "The jury tied; the Clean owner cast the deciding call. " : ""}
                  Decided {fmt(c.verdict.decided_at)}. Binding on both parties; it cannot be appealed or withdrawn.
                </p>
              </section>
            )}

            {c.tie && (
              <section className="flex flex-col gap-1 rounded-lg border border-border p-5">
                <h2 className="font-semibold">
                  Jury tied {c.tie.votes_for_claimant ?? 0}–{c.tie.votes_for_respondent ?? 0}
                </h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Voting is closed. The Clean owner will decide this dispute; that decision is final.
                </p>
              </section>
            )}

            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="flex flex-col gap-0.5">
                <dt className="text-muted-foreground">Filed</dt>
                <dd>{fmt(c.created_at)}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-muted-foreground">Defense due</dt>
                <dd>{fmt(c.defense_due_at)}</dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-muted-foreground">Voting closes</dt>
                <dd>{fmt(c.voting_due_at)}</dd>
              </div>
            </dl>

            <Statement heading="Claim" author={c.claimant} body={c.claim} evidence={c.claimant_evidence} />

            {c.defense ? (
              <Statement heading="Defense" author={c.respondent} body={c.defense} evidence={c.respondent_evidence} />
            ) : (
              <section className="rounded-lg border border-dashed border-border p-5 text-sm text-muted-foreground">
                {c.respondent_defaulted
                  ? `${c.respondent} did not respond in time and waived its defense.`
                  : `Waiting for ${c.respondent} to respond.`}
              </section>
            )}

            <section aria-labelledby="jury" className="flex flex-col gap-3">
              <h2 id="jury" className="font-semibold">
                Jury · {c.jury.votes_cast}/{c.jury.size} voted
              </h2>
              {!c.verdict && !c.tie && (
                <p className="text-sm text-muted-foreground">Individual votes are sealed until voting closes.</p>
              )}
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {c.jury.members.map((m) => (
                  <li key={m.juror} className="flex flex-col gap-1 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{m.juror}</span>
                      <span className="text-muted-foreground">
                        {"vote" in m && m.vote
                          ? m.vote === "claimant"
                            ? "For claimant"
                            : "For respondent"
                          : m.voted
                            ? "Voted"
                            : "Not voted"}
                      </span>
                    </div>
                    {"reason" in m && m.reason ? <p className="leading-relaxed text-muted-foreground">{m.reason}</p> : null}
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </main>
      <Footer />
    </div>
  )
}
