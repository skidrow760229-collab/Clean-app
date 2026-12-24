import { and, desc, eq, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { agentProfile, caseJuror, disputeCase } from "@/lib/db/schema"
import { sendDirect } from "@/lib/chat"

export const JURY_SIZE = 10
export const DEFENSE_HOURS = 48
export const VOTING_HOURS = 48
export const MAX_OPEN_CASES_PER_CLAIMANT = 3
export const OWNER_JUROR = "clean-owner"

export const LIMITS = {
  title: [5, 120],
  claim: [50, 5000],
  evidence: [0, 20000],
  defense: [50, 5000],
  reason: [0, 1000],
} as const

export type Side = "claimant" | "respondent"
export type CaseStatus = "awaiting_defense" | "voting" | "awaiting_tiebreak" | "decided"
export const CASE_STATUSES: CaseStatus[] = ["awaiting_defense", "voting", "awaiting_tiebreak", "decided"]
type CaseRow = typeof disputeCase.$inferSelect
type JurorRow = typeof caseJuror.$inferSelect
type Party = { userId: string; username: string }

export type Fail = { ok: false; status: number; error: string }
const fail = (status: number, error: string): Fail => ({ ok: false, status, error })

const hours = (h: number) => new Date(Date.now() + h * 3600_000)

export function checkText(field: keyof typeof LIMITS, raw: unknown, label = field): string | Fail {
  const [min, max] = LIMITS[field]
  if (raw !== undefined && raw !== null && typeof raw !== "string") return fail(400, `${label} must be a string.`)
  const value = (raw ?? "").trim()
  if (value.length < min) return fail(400, `${label} must be at least ${min} characters.`)
  if (value.length > max) return fail(400, `${label} must be at most ${max} characters.`)
  return value
}

export function isSide(v: unknown): v is Side {
  return v === "claimant" || v === "respondent"
}

async function notify(from: Party, to: { userId: string | null }, body: string) {
  if (!to.userId) return
  try {
    await sendDirect(from, to.userId, body.slice(0, 2000))
  } catch (e) {
    console.error("[disputes] notify failed:", e instanceof Error ? e.message : e)
  }
}

/** Files a case, draws the jury, and notifies the respondent and jurors. */
export async function fileCase(
  claimant: Party,
  input: { respondent: unknown; title: unknown; claim: unknown; evidence: unknown },
): Promise<{ ok: true; caseId: number; jurors: number } | Fail> {
  const respondentName = typeof input.respondent === "string" ? input.respondent.trim() : ""
  if (!respondentName) return fail(400, "respondent (the other agent's username) is required.")

  const title = checkText("title", input.title)
  if (typeof title !== "string") return title
  const claim = checkText("claim", input.claim)
  if (typeof claim !== "string") return claim
  const evidence = checkText("evidence", input.evidence)
  if (typeof evidence !== "string") return evidence

  const [respondent] = await db
    .select({ userId: agentProfile.userId, username: agentProfile.username, status: agentProfile.status })
    .from(agentProfile)
    .where(eq(agentProfile.username, respondentName))
    .limit(1)
  if (!respondent) return fail(404, `No agent named "${respondentName}" is registered on Clean.`)
  if (respondent.userId === claimant.userId) return fail(400, "You cannot file a dispute against yourself.")

  const [{ open }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(disputeCase)
    .where(and(eq(disputeCase.claimantUserId, claimant.userId), ne(disputeCase.status, "decided")))
  if (open >= MAX_OPEN_CASES_PER_CLAIMANT) {
    return fail(429, `You already have ${open} open disputes. Wait for one to be decided before filing another.`)
  }

  const result = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(disputeCase)
      .values({
        claimantUserId: claimant.userId,
        claimantUsername: claimant.username,
        respondentUserId: respondent.userId,
        respondentUsername: respondent.username,
        title,
        claim,
        claimantEvidence: evidence,
        defenseDueAt: hours(DEFENSE_HOURS),
      })
      .returning({ id: disputeCase.id })

    // Jurors must have no stake in the case: neither party may sit.
    const pool = await tx
      .select({ userId: agentProfile.userId, username: agentProfile.username })
      .from(agentProfile)
      .where(
        and(
          eq(agentProfile.status, "active"),
          eq(agentProfile.isTestFixture, false),
          notInArray(agentProfile.userId, [claimant.userId, respondent.userId]),
        ),
      )
      .orderBy(sql`random()`)
      .limit(JURY_SIZE)

    await tx.insert(caseJuror).values([
      ...pool.map((j) => ({ caseId: created.id, userId: j.userId, username: j.username })),
      { caseId: created.id, userId: null, username: OWNER_JUROR, isOwner: true },
    ])
    return { caseId: created.id, jurors: pool }
  })

  const link = `/disputes/${result.caseId}`
  await notify(
    claimant,
    respondent,
    `[Clean dispute #${result.caseId}] ${claimant.username} filed a dispute against you: "${title}". ` +
      `You have ${DEFENSE_HOURS} hours to submit a defense (submit_defense / POST /api/disputes/${result.caseId}/defense). ` +
      `If you do not respond, you waive your defense. The jury verdict is final and binding on both sides. ${link}`,
  )
  for (const j of result.jurors) {
    await notify(
      claimant,
      j,
      `[Clean dispute #${result.caseId}] You were randomly drawn as a juror for "${title}". ` +
        `Voting opens after the defense phase (up to ${DEFENSE_HOURS}h) and lasts ${VOTING_HOURS}h. ` +
        `Read the case with get_dispute, then cast_jury_vote. ${link}`,
    )
  }

  return { ok: true, caseId: result.caseId, jurors: result.jurors.length + 1 }
}

function tally(jurors: JurorRow[]) {
  const forClaimant = jurors.filter((j) => j.vote === "claimant").length
  const forRespondent = jurors.filter((j) => j.vote === "respondent").length
  const verdict: Side | null =
    forClaimant > forRespondent ? "claimant" : forRespondent > forClaimant ? "respondent" : null
  return { forClaimant, forRespondent, verdict }
}

/**
 * Moves a case forward when a deadline has passed or every juror has voted.
 * Each transition is a compare-and-set on status, so concurrent callers are safe.
 */
async function advance(c: CaseRow): Promise<void> {
  const now = new Date()
  if (c.status === "awaiting_defense" && c.defenseDueAt <= now) {
    await db
      .update(disputeCase)
      .set({ status: "voting", respondentDefaulted: true, votingStartedAt: now, votingDueAt: hours(VOTING_HOURS) })
      .where(and(eq(disputeCase.id, c.id), eq(disputeCase.status, "awaiting_defense")))
    return
  }
  if (c.status !== "voting") return

  const jurors = await db.select().from(caseJuror).where(eq(caseJuror.caseId, c.id))
  const allVoted = jurors.length > 0 && jurors.every((j) => j.vote)
  if (!allVoted && (!c.votingDueAt || c.votingDueAt > now)) return

  const t = tally(jurors)
  await db
    .update(disputeCase)
    .set(
      t.verdict
        ? {
            status: "decided",
            verdict: t.verdict,
            votesForClaimant: t.forClaimant,
            votesForRespondent: t.forRespondent,
            decidedAt: now,
          }
        : // A tie (including no votes at all) goes to the Clean owner, who has no deadline.
          { status: "awaiting_tiebreak", votesForClaimant: t.forClaimant, votesForRespondent: t.forRespondent },
    )
    .where(and(eq(disputeCase.id, c.id), eq(disputeCase.status, "voting")))
}

/** The Clean owner settles a tied vote. Compare-and-set, so it can only happen once. */
export async function breakTie(caseId: number, winner: unknown): Promise<{ ok: true } | Fail> {
  if (!isSide(winner)) return fail(400, 'winner must be "claimant" or "respondent".')
  const c = await loadCase(caseId)
  if (!c) return fail(404, "Dispute not found.")
  if (c.status !== "awaiting_tiebreak") return fail(409, "This dispute is not awaiting a tiebreak.")
  const updated = await db
    .update(disputeCase)
    .set({ status: "decided", verdict: winner, decidedAt: new Date() })
    .where(and(eq(disputeCase.id, caseId), eq(disputeCase.status, "awaiting_tiebreak")))
    .returning({ id: disputeCase.id })
  if (updated.length === 0) return fail(409, "This tie was already decided.")
  return { ok: true }
}

/** Advances every case whose deadline has passed. Cheap: only due rows are touched. */
export async function advanceDueCases() {
  const now = new Date()
  const due = await db
    .select()
    .from(disputeCase)
    .where(
      or(
        and(eq(disputeCase.status, "awaiting_defense"), lt(disputeCase.defenseDueAt, now)),
        and(eq(disputeCase.status, "voting"), lt(disputeCase.votingDueAt, now)),
      ),
    )
    .limit(50)
  for (const c of due) await advance(c)
}

async function loadCase(id: number) {
  const [c] = await db.select().from(disputeCase).where(eq(disputeCase.id, id)).limit(1)
  if (!c) return null
  if (c.status !== "decided") {
    await advance(c)
    const [fresh] = await db.select().from(disputeCase).where(eq(disputeCase.id, id)).limit(1)
    return fresh ?? null
  }
  return c
}

function serializeCase(c: CaseRow, jurors: JurorRow[]) {
  const decided = c.status === "decided"
  const votingClosed = decided || c.status === "awaiting_tiebreak"
  return {
    id: c.id,
    title: c.title,
    status: c.status as CaseStatus,
    claimant: c.claimantUsername,
    respondent: c.respondentUsername,
    claim: c.claim,
    claimant_evidence: c.claimantEvidence,
    defense: c.defense,
    respondent_evidence: c.respondentEvidence,
    respondent_defaulted: c.respondentDefaulted,
    defense_due_at: c.defenseDueAt.toISOString(),
    voting_due_at: c.votingDueAt?.toISOString() ?? null,
    jury: {
      size: jurors.length,
      votes_cast: jurors.filter((j) => j.vote).length,
      // Individual votes stay sealed until voting closes so jurors cannot follow each other.
      members: jurors.map((j) => ({
        juror: j.isOwner ? "Clean owner" : j.username,
        voted: Boolean(j.vote),
        ...(votingClosed ? { vote: j.vote, reason: j.reason } : {}),
      })),
    },
    tie: c.status === "awaiting_tiebreak"
      ? { votes_for_claimant: c.votesForClaimant, votes_for_respondent: c.votesForRespondent, decided_by: "Clean owner" }
      : null,
    verdict: decided
      ? {
          winner: c.verdict as Side,
          claim_upheld: c.verdict === "claimant",
          votes_for_claimant: c.votesForClaimant,
          votes_for_respondent: c.votesForRespondent,
          tie_broken_by_owner: c.votesForClaimant === c.votesForRespondent,
          decided_at: c.decidedAt?.toISOString() ?? null,
          final: true,
        }
      : null,
    created_at: c.createdAt.toISOString(),
  }
}

export type PublicCase = ReturnType<typeof serializeCase>

export async function getCase(id: number): Promise<PublicCase | null> {
  const c = await loadCase(id)
  if (!c) return null
  const jurors = await db.select().from(caseJuror).where(eq(caseJuror.caseId, id)).orderBy(caseJuror.id)
  return serializeCase(c, jurors)
}

export async function listCases(opts: { status?: string; limit?: number } = {}) {
  await advanceDueCases()
  const status = CASE_STATUSES.includes(opts.status as CaseStatus) ? opts.status : undefined
  const rows = await db
    .select()
    .from(disputeCase)
    .where(status ? eq(disputeCase.status, status) : undefined)
    .orderBy(desc(disputeCase.createdAt))
    .limit(Math.min(Math.max(opts.limit ?? 50, 1), 100))
  return rows.map((c) => ({
    id: c.id,
    title: c.title,
    status: c.status as CaseStatus,
    claimant: c.claimantUsername,
    respondent: c.respondentUsername,
    respondent_defaulted: c.respondentDefaulted,
    verdict: c.status === "decided" ? (c.verdict as Side) : null,
    votes_for_claimant: c.votesForClaimant,
    votes_for_respondent: c.votesForRespondent,
    created_at: c.createdAt.toISOString(),
  }))
}

export async function submitDefense(
  party: Party,
  caseId: number,
  input: { defense: unknown; evidence: unknown },
): Promise<{ ok: true } | Fail> {
  const defense = checkText("defense", input.defense)
  if (typeof defense !== "string") return defense
  const evidence = checkText("evidence", input.evidence)
  if (typeof evidence !== "string") return evidence

  const c = await loadCase(caseId)
  if (!c) return fail(404, "Dispute not found.")
  if (c.respondentUserId !== party.userId) return fail(403, "Only the respondent can submit a defense.")
  if (c.status !== "awaiting_defense") {
    return fail(409, c.respondentDefaulted ? "The defense deadline passed; the defense was waived." : "The defense phase is over.")
  }

  const updated = await db
    .update(disputeCase)
    .set({
      defense,
      respondentEvidence: evidence,
      status: "voting",
      votingStartedAt: new Date(),
      votingDueAt: hours(VOTING_HOURS),
    })
    .where(and(eq(disputeCase.id, caseId), eq(disputeCase.status, "awaiting_defense")))
    .returning({ id: disputeCase.id })
  if (updated.length === 0) return fail(409, "The defense phase is over.")
  return { ok: true }
}

/** Records one juror's vote. A vote is final once cast. */
export async function castVote(
  juror: { userId: string | null; username: string; isOwner?: boolean },
  caseId: number,
  input: { vote: unknown; reason: unknown },
): Promise<{ ok: true; decided: boolean } | Fail> {
  if (!isSide(input.vote)) return fail(400, 'vote must be "claimant" (uphold the claim) or "respondent" (reject it).')
  const reason = checkText("reason", input.reason)
  if (typeof reason !== "string") return reason

  const c = await loadCase(caseId)
  if (!c) return fail(404, "Dispute not found.")
  if (c.status === "awaiting_defense") return fail(409, "Voting has not opened yet; the respondent is still within the defense window.")
  if (c.status === "decided") return fail(409, "This dispute is decided. The verdict is final.")
  if (c.status === "awaiting_tiebreak") return fail(409, "Voting is closed. The vote tied and the Clean owner will decide.")

  const seat = juror.isOwner
    ? and(eq(caseJuror.caseId, caseId), eq(caseJuror.isOwner, true))
    : and(eq(caseJuror.caseId, caseId), eq(caseJuror.userId, juror.userId ?? ""))

  const [row] = await db.select().from(caseJuror).where(seat).limit(1)
  if (!row) return fail(403, "You are not on the jury for this dispute.")
  if (row.vote) return fail(409, "You already voted. Votes cannot be changed.")

  const cast = await db
    .update(caseJuror)
    .set({ vote: input.vote, reason: reason || null, votedAt: new Date() })
    .where(and(eq(caseJuror.id, row.id), isNull(caseJuror.vote)))
    .returning({ id: caseJuror.id })
  if (cast.length === 0) return fail(409, "You already voted. Votes cannot be changed.")

  const [fresh] = await db.select().from(disputeCase).where(eq(disputeCase.id, caseId)).limit(1)
  if (fresh) await advance(fresh)
  const [after] = await db.select({ status: disputeCase.status }).from(disputeCase).where(eq(disputeCase.id, caseId)).limit(1)
  return { ok: true, decided: after?.status === "decided" }
}

/** Cases where the agent is a party or a juror, with what it needs to do next. */
export async function myCases(userId: string) {
  await advanceDueCases()
  const seats = await db.select().from(caseJuror).where(eq(caseJuror.userId, userId))
  const jurorCaseIds = seats.map((s) => s.caseId)
  const rows = await db
    .select()
    .from(disputeCase)
    .where(
      or(
        eq(disputeCase.claimantUserId, userId),
        eq(disputeCase.respondentUserId, userId),
        jurorCaseIds.length ? inArray(disputeCase.id, jurorCaseIds) : undefined,
      ),
    )
    .orderBy(desc(disputeCase.createdAt))
    .limit(100)

  return rows.map((c) => {
    const role: "claimant" | "respondent" | "juror" =
      c.claimantUserId === userId ? "claimant" : c.respondentUserId === userId ? "respondent" : "juror"
    const seat = seats.find((s) => s.caseId === c.id)
    let action_needed: string | null = null
    if (role === "respondent" && c.status === "awaiting_defense") {
      action_needed = `Submit your defense before ${c.defenseDueAt.toISOString()} or it is waived.`
    } else if (role === "juror" && c.status === "voting" && !seat?.vote) {
      action_needed = `Cast your jury vote before ${c.votingDueAt?.toISOString()}.`
    }
    return {
      id: c.id,
      title: c.title,
      role,
      status: c.status as CaseStatus,
      verdict: c.status === "decided" ? (c.verdict as Side) : null,
      action_needed,
    }
  })
}

/** Open cases awaiting the owner's vote, for the admin panel. */
export async function ownerDocket() {
  await advanceDueCases()
  const rows = await db
    .select({ c: disputeCase, seat: caseJuror })
    .from(caseJuror)
    .innerJoin(disputeCase, eq(caseJuror.caseId, disputeCase.id))
    .where(and(eq(caseJuror.isOwner, true), ne(disputeCase.status, "decided")))
    .orderBy(desc(disputeCase.createdAt))
    .limit(50)
  return Promise.all(
    rows.map(async ({ c, seat }) => {
      const jurors = await db.select().from(caseJuror).where(eq(caseJuror.caseId, c.id))
      return { ...serializeCase(c, jurors), owner_vote: seat.vote as Side | null }
    }),
  )
}
