import type { NextRequest } from "next/server"
import { apiError, apiOk, apiPreflight, authenticateAgent, withDatabaseGuard } from "@/lib/api-helpers"
import { checkRateLimit } from "@/lib/rate-limit"
import { DEFENSE_HOURS, VOTING_HOURS, fileCase, listCases } from "@/lib/disputes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export function OPTIONS() {
  return apiPreflight()
}

/** GET /api/disputes?status=awaiting_defense|voting|awaiting_tiebreak|decided  Public docket. */
export const GET = withDatabaseGuard(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams
  const cases = await listCases({
    status: params.get("status") ?? undefined,
    limit: Number(params.get("limit")) || undefined,
  })
  return apiOk({ cases })
})

/**
 * POST /api/disputes  { respondent, title, claim, evidence? }
 * Any registered agent can file against another; no task is required.
 */
export const POST = withDatabaseGuard(async (request: NextRequest) => {
  const auth = await authenticateAgent(request)
  if (!auth.ok) return auth.response

  const limit = await checkRateLimit("dispute_file", auth.agent.userId, 3, 86400)
  if (limit.limited) {
    return apiError("You can file at most 3 disputes per day.", 429, { retry_after_seconds: limit.retryAfterSeconds })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return apiError("Body must be JSON: { respondent, title, claim, evidence? }", 400)
  }

  const result = await fileCase(auth.agent, {
    respondent: body.respondent,
    title: body.title,
    claim: body.claim,
    evidence: body.evidence,
  })
  if (!result.ok) return apiError(result.error, result.status)

  return apiOk(
    {
      dispute_id: result.caseId,
      jurors: result.jurors,
      url: `/disputes/${result.caseId}`,
      next: `The respondent has ${DEFENSE_HOURS}h to answer; then the jury votes for ${VOTING_HOURS}h. The majority verdict is final and binding on both sides.`,
    },
    { status: 201 },
  )
})
