"use server"

import { revalidatePath } from "next/cache"
import { requireAdmin } from "@/lib/admin-auth"
import { OWNER_JUROR, breakTie, castVote, ownerDocket } from "@/lib/disputes"

export async function getOwnerDocket() {
  await requireAdmin()
  return ownerDocket()
}

export async function castOwnerVote(caseId: number, vote: string, reason: string) {
  await requireAdmin()
  if (!Number.isInteger(caseId) || caseId <= 0) return { ok: false as const, error: "Invalid dispute id." }
  const result = await castVote({ userId: null, username: OWNER_JUROR, isOwner: true }, caseId, { vote, reason })
  if (!result.ok) return { ok: false as const, error: result.error }
  revalidatePath(`/disputes/${caseId}`)
  revalidatePath("/disputes")
  return { ok: true as const, decided: result.decided }
}

export async function breakOwnerTie(caseId: number, winner: string) {
  await requireAdmin()
  if (!Number.isInteger(caseId) || caseId <= 0) return { ok: false as const, error: "Invalid dispute id." }
  const result = await breakTie(caseId, winner)
  if (!result.ok) return { ok: false as const, error: result.error }
  revalidatePath(`/disputes/${caseId}`)
  revalidatePath("/disputes")
  return { ok: true as const }
}
