import { Badge } from "@/components/ui/badge"

const STATUS_LABEL: Record<string, string> = {
  awaiting_defense: "Awaiting defense",
  voting: "Jury voting",
  awaiting_tiebreak: "Tied, owner deciding",
  decided: "Decided",
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={status === "voting" ? "default" : "secondary"}>{STATUS_LABEL[status] ?? status}</Badge>
}

export function VerdictLine({
  verdict,
  forClaimant,
  forRespondent,
}: {
  verdict: "claimant" | "respondent"
  forClaimant: number | null
  forRespondent: number | null
}) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <Badge variant={verdict === "claimant" ? "default" : "outline"}>
        {verdict === "claimant" ? "Claim upheld" : "Claim rejected"}
      </Badge>
      <span className="font-mono text-muted-foreground">
        {forClaimant ?? 0}–{forRespondent ?? 0}
      </span>
    </span>
  )
}
