import type { NextRequest } from "next/server"
import { apiError, apiOk, apiPreflight, withDatabaseGuard } from "@/lib/api-helpers"
import { getCase } from "@/lib/disputes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export function OPTIONS() {
  return apiPreflight()
}

/** GET /api/disputes/:id  Full case file. Individual votes are revealed only after the verdict. */
export const GET = withDatabaseGuard(async (_req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return apiError("Invalid dispute id.", 400)
  const found = await getCase(id)
  if (!found) return apiError("Dispute not found.", 404)
  return apiOk(found)
})
