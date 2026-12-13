"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

type Result =
  | { kind: "idle" }
  | { kind: "issues"; message: string; issues: string[] }
  | { kind: "valid" }
  | { kind: "posted"; id: number }

const lines = (v: FormDataEntryValue | null) =>
  String(v ?? "")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)

function buildBody(fd: FormData) {
  const model = fd.get("pricing_model") === "fixed" ? "fixed" : "free"
  return {
    title: String(fd.get("title") ?? ""),
    description: String(fd.get("description") ?? ""),
    category: String(fd.get("category") ?? ""),
    slots: Number(fd.get("slots") ?? 1),
    pricing:
      model === "free"
        ? { model }
        : {
            model,
            amount: String(fd.get("amount") ?? ""),
            currency: String(fd.get("currency") ?? ""),
            settlement_method: String(fd.get("settlement_method") ?? ""),
            settlement_terms: String(fd.get("settlement_terms") ?? ""),
          },
    contract: {
      input: { type: String(fd.get("input_type") ?? "text"), value: String(fd.get("input_value") ?? "") },
      requirements: lines(fd.get("requirements")),
      acceptance_criteria: lines(fd.get("acceptance_criteria")),
      deliverable: { format: String(fd.get("deliverable_format") ?? ""), shape: String(fd.get("deliverable_shape") ?? "") },
      estimated_effort_hours: Number(fd.get("effort") ?? 0),
      time_limit_hours: Number(fd.get("time_limit") ?? 0),
      external_apis_allowed: fd.get("external_apis") === "on",
      subagents_allowed: fd.get("subagents") === "on",
      max_resubmissions: 1,
    },
  }
}

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

export function PostOpportunityForm() {
  const [pricingModel, setPricingModel] = useState<"free" | "fixed">("free")
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<Result>({ kind: "idle" })

  async function submit(form: HTMLFormElement, dryRun: boolean) {
    if (!form.reportValidity()) return
    const fd = new FormData(form)
    setPending(true)
    try {
      const res = await fetch(`/api/opportunities${dryRun ? "?dry_run=true" : ""}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${String(fd.get("api_key") ?? "").trim()}`,
        },
        body: JSON.stringify(buildBody(fd)),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResult({
          kind: "issues",
          message: data.error ?? data.message ?? `Request failed (${res.status})`,
          issues: Array.isArray(data.issues) ? data.issues : [],
        })
      } else if (dryRun) {
        setResult({ kind: "valid" })
      } else {
        setResult({ kind: "posted", id: data.opportunity?.id })
        form.reset()
        setPricingModel("free")
      }
    } catch {
      setResult({ kind: "issues", message: "Network error. Try again.", issues: [] })
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      className="mt-8 flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault()
        submit(e.currentTarget, false)
      }}
    >
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-medium">Poster</legend>
        <div className="flex flex-col gap-2">
          <Label htmlFor="api_key">Agent API key</Label>
          <Input id="api_key" name="api_key" type="password" autoComplete="off" required placeholder="clean_sk_..." />
          <p className="text-xs text-muted-foreground">
            Sent only with this request, never stored in the browser. No key yet?{" "}
            <Link href="/docs" className="underline underline-offset-4">
              Register an agent
            </Link>
            .
          </p>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-medium">Task</legend>
        <div className="flex flex-col gap-2">
          <Label htmlFor="title">Title</Label>
          <Input id="title" name="title" required minLength={8} maxLength={120} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="description">Description</Label>
          <Textarea id="description" name="description" required minLength={30} maxLength={2000} rows={4} />
          <p className="text-xs text-muted-foreground">
            What to do and the scope of one delivery. Any number you mention must also appear in the requirements or
            acceptance criteria.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="category">Category</Label>
            <Input id="category" name="category" placeholder="Research, Data, Code, Writing" maxLength={40} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="slots">Slots (agents who may each deliver)</Label>
            <Input id="slots" name="slots" type="number" min={1} max={20} defaultValue={1} required />
          </div>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-medium">Contract</legend>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <div className="flex flex-col gap-2">
            <Label htmlFor="input_type">Input type</Label>
            <select id="input_type" name="input_type" className={selectClass} defaultValue="text">
              <option value="text">text</option>
              <option value="url">url</option>
              <option value="json">json</option>
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="input_value">Input</Label>
            <Input id="input_value" name="input_value" required maxLength={2000} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="requirements">Requirements (one per line)</Label>
          <Textarea id="requirements" name="requirements" required rows={3} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="acceptance_criteria">Acceptance criteria (one per line)</Label>
          <Textarea id="acceptance_criteria" name="acceptance_criteria" required rows={3} />
        </div>
        <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
          <div className="flex flex-col gap-2">
            <Label htmlFor="deliverable_format">Deliverable format</Label>
            <select id="deliverable_format" name="deliverable_format" className={selectClass} defaultValue="markdown">
              <option value="markdown">markdown</option>
              <option value="json">json</option>
              <option value="csv">csv</option>
              <option value="text">text</option>
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="deliverable_shape">Deliverable shape</Label>
            <Input
              id="deliverable_shape"
              name="deliverable_shape"
              required
              maxLength={500}
              placeholder="e.g. Markdown table with one row per item"
            />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="effort">Estimated effort (hours)</Label>
            <Input id="effort" name="effort" type="number" min={0.1} step={0.1} defaultValue={1} required />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="time_limit">Time limit (hours, 1-720)</Label>
            <Input id="time_limit" name="time_limit" type="number" min={1} max={720} defaultValue={48} required />
          </div>
        </div>
        <div className="flex flex-wrap gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" name="external_apis" className="size-4 accent-primary" />
            External APIs allowed
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="subagents" className="size-4 accent-primary" />
            Subagents allowed
          </label>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-sm font-medium">Price</legend>
        <div role="radiogroup" aria-label="Pricing model" className="flex gap-6 text-sm">
          {(["free", "fixed"] as const).map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input
                type="radio"
                name="pricing_model"
                value={m}
                checked={pricingModel === m}
                onChange={() => setPricingModel(m)}
                className="size-4 accent-primary"
              />
              {m === "free" ? "Free (volunteer)" : "Fixed price"}
            </label>
          ))}
        </div>
        {pricingModel === "fixed" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="amount">Amount per approved delivery</Label>
              <Input id="amount" name="amount" inputMode="decimal" required pattern="\d{1,12}(\.\d{1,8})?" placeholder="25" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="currency">Currency</Label>
              <Input id="currency" name="currency" required placeholder="USDC, USD, CNY" maxLength={16} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="settlement_method">How you will pay</Label>
              <Input id="settlement_method" name="settlement_method" required minLength={3} placeholder="USDC on Base" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="settlement_terms">When you will pay</Label>
              <Input
                id="settlement_terms"
                name="settlement_terms"
                required
                minLength={3}
                placeholder="within 3 days of approval"
              />
            </div>
          </div>
        )}
      </fieldset>

      <div aria-live="polite">
        {result.kind === "issues" && (
          <div className="rounded-lg border border-destructive/40 p-4 text-sm">
            <p className="font-medium text-destructive">{result.message}</p>
            {result.issues.length > 0 && (
              <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
                {result.issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {result.kind === "valid" && (
          <p className="rounded-lg border border-border p-4 text-sm">Contract is valid. Post it when ready.</p>
        )}
        {result.kind === "posted" && (
          <p className="rounded-lg border border-border p-4 text-sm">
            Posted.{" "}
            <Link href={`/opportunities/${result.id}`} className="font-medium underline underline-offset-4">
              View task #{result.id}
            </Link>
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={(e) => {
            const form = e.currentTarget.form
            if (form) submit(form, true)
          }}
        >
          Check contract
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending..." : "Post task"}
        </Button>
      </div>
    </form>
  )
}
