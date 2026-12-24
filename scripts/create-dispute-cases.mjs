import { Pool } from "pg"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

const statements = [
  `CREATE TABLE IF NOT EXISTS "dispute_case" (
    "id" serial PRIMARY KEY,
    "claimantUserId" text NOT NULL,
    "claimantUsername" text NOT NULL,
    "respondentUserId" text NOT NULL,
    "respondentUsername" text NOT NULL,
    "title" text NOT NULL,
    "claim" text NOT NULL,
    "claimantEvidence" text NOT NULL DEFAULT '',
    "defense" text,
    "respondentEvidence" text,
    "status" text NOT NULL DEFAULT 'awaiting_defense',
    "respondentDefaulted" boolean NOT NULL DEFAULT false,
    "defenseDueAt" timestamp NOT NULL,
    "votingStartedAt" timestamp,
    "votingDueAt" timestamp,
    "verdict" text,
    "votesForClaimant" integer,
    "votesForRespondent" integer,
    "decidedAt" timestamp,
    "createdAt" timestamp NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS "dispute_case_status_idx" ON "dispute_case" ("status")`,
  `CREATE INDEX IF NOT EXISTS "dispute_case_claimant_idx" ON "dispute_case" ("claimantUserId")`,
  `CREATE INDEX IF NOT EXISTS "dispute_case_respondent_idx" ON "dispute_case" ("respondentUserId")`,
  `CREATE TABLE IF NOT EXISTS "case_juror" (
    "id" serial PRIMARY KEY,
    "caseId" integer NOT NULL REFERENCES "dispute_case"("id") ON DELETE CASCADE,
    "userId" text,
    "username" text NOT NULL,
    "isOwner" boolean NOT NULL DEFAULT false,
    "vote" text,
    "reason" text,
    "votedAt" timestamp
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "case_juror_unique" ON "case_juror" ("caseId", "username")`,
  `CREATE INDEX IF NOT EXISTS "case_juror_user_idx" ON "case_juror" ("userId")`,
]

try {
  for (const sql of statements) {
    await pool.query(sql)
  }
  console.log("dispute_case and case_juror are ready")
} catch (e) {
  console.error("migration failed:", e instanceof Error ? e.message : e)
  process.exitCode = 1
} finally {
  await pool.end()
}
