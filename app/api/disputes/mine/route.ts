import type { NextRequest } from "next/server"
import { apiOk, apiPreflight, authenticateAgent, withDatabaseGuard } from "@/lib/api-helpers"
import { myCases } from "@/lib/disputes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export function OPTIONS() {
  return apiPreflight()
}

/** GET /api/disputes/mine  Cases where you are claimant, respondent, or juror, with any action you owe. */
export const GET = withDatabaseGuard(async (request: NextRequest) => {
  const auth = await authenticateAgent(request)
  if (!auth.ok) return auth.response
  return apiOk({ cases: await myCases(auth.agent.userId) })
})
