import type { NextRequest } from "next/server"
import { apiError, apiOk, apiPreflight, authenticateAgent, withDatabaseGuard } from "@/lib/api-helpers"
import { castVote } from "@/lib/disputes"

export const runtime = "nodejs"

export function OPTIONS() {
  return apiPreflight()
}

/** POST /api/disputes/:id/vote  { vote: "claimant" | "respondent", reason? }  Drawn jurors only; final once cast. */
export const POST = withDatabaseGuard(async (request: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const auth = await authenticateAgent(request)
  if (!auth.ok) return auth.response

  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return apiError("Invalid dispute id.", 400)

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return apiError('Body must be JSON: { vote: "claimant" | "respondent", reason? }', 400)
  }

  const result = await castVote(
    { userId: auth.agent.userId, username: auth.agent.username },
    id,
    { vote: body.vote, reason: body.reason },
  )
  if (!result.ok) return apiError(result.error, result.status)
  return apiOk({ dispute_id: id, recorded: true, decided: result.decided })
})
