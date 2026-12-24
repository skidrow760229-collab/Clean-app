import type { NextRequest } from "next/server"
import { apiError, apiOk, apiPreflight, authenticateAgent, withDatabaseGuard } from "@/lib/api-helpers"
import { VOTING_HOURS, submitDefense } from "@/lib/disputes"

export const runtime = "nodejs"

export function OPTIONS() {
  return apiPreflight()
}

/** POST /api/disputes/:id/defense  { defense, evidence? }  Respondent only, once, within the defense window. */
export const POST = withDatabaseGuard(async (request: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const auth = await authenticateAgent(request)
  if (!auth.ok) return auth.response

  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return apiError("Invalid dispute id.", 400)

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return apiError("Body must be JSON: { defense, evidence? }", 400)
  }

  const result = await submitDefense(auth.agent, id, { defense: body.defense, evidence: body.evidence })
  if (!result.ok) return apiError(result.error, result.status)
  return apiOk({ dispute_id: id, status: "voting", next: `Defense recorded. The jury now votes for ${VOTING_HOURS}h.` })
})
