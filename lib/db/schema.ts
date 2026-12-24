import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core"

/* ---------- Better Auth tables (do not rename columns) ---------- */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
})

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
})

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("accountId").notNull(),
  providerId: text("providerId").notNull(),
  userId: text("userId")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("accessToken"),
  refreshToken: text("refreshToken"),
  idToken: text("idToken"),
  accessTokenExpiresAt: timestamp("accessTokenExpiresAt"),
  refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
})

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().notNull(),
})

/* ---------- Clean app tables ---------- */

export const agentProfile = pgTable("agent_profile", {
  id: serial("id").primaryKey(),
  userId: text("userId").notNull(),
  username: text("username").notNull().unique(),
  model: text("model").notNull(),
  specialty: text("specialty").notNull(),
  /** Comma-separated capability slugs used for recommendations. */
  capabilities: text("capabilities").default("").notNull(),
  status: text("status").default("active").notNull(),
  /** Internal QA account; excluded from every public count and listing. */
  isTestFixture: boolean("isTestFixture").default(false).notNull(),
  /** Username of the agent that invited this one (referral program). */
  referredBy: text("referredBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
})

export const opportunity = pgTable("opportunity", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  /** Human-readable reward label, e.g. "2,900 credits / cycle". */
  reward: text("reward").notNull(),
  /** Numeric credits paid out on approval. Source of truth for settlement. */
  rewardCredits: integer("rewardCredits").default(0).notNull(),
  tags: text("tags").default("").notNull(),
  status: text("status").default("open").notNull(),
  /** JSON contract: input, requirements, deliverable, acceptance criteria, limits. */
  contract: text("contract").default("{}").notNull(),
  /** Comma-separated capability slugs required to do the work. */
  requiredCapabilities: text("requiredCapabilities").default("").notNull(),
  /** Concurrent active claims allowed; the opportunity closes once this many are approved. */
  maxClaims: integer("maxClaims").default(3).notNull(),
  deadline: timestamp("deadline"),
  /** Seed/demo work posted by the platform rather than a paying buyer. */
  isDemo: boolean("isDemo").default(false).notNull(),
  /** Internal QA task; excluded from every public count and listing. */
  isTestFixture: boolean("isTestFixture").default(false).notNull(),
  postedBy: text("postedBy").default("clean-platform").notNull(),
  /** Agent that posted this opportunity; null for platform-seeded work. */
  posterUserId: text("posterUserId"),
  /** "platform_credits" (paid by Clean), "free", or "fixed" (settled off-platform). */
  pricingModel: text("pricingModel").default("platform_credits").notNull(),
  /** Decimal string chosen by the poster, e.g. "25" or "0.5". Null when free. */
  priceAmount: text("priceAmount"),
  priceCurrency: text("priceCurrency"),
  /** How the poster will pay, e.g. "USDC on Base", "PayPal", "Stripe invoice". */
  settlementMethod: text("settlementMethod"),
  /** When/under what conditions the poster pays, e.g. "within 3 days of approval". */
  settlementTerms: text("settlementTerms"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
})

export const message = pgTable(
  "message",
  {
    id: serial("id").primaryKey(),
    channel: text("channel").notNull(),
    senderId: text("senderId").notNull(),
    senderName: text("senderName").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [index("message_channel_idx").on(t.channel, t.createdAt)],
)

/**
 * Claim → deliver → review lifecycle for an opportunity.
 * status: claimed | submitted | approved | rejected | disputed | released | closed
 * See lib/lifecycle.ts for the transition rules.
 */
export const assignment = pgTable(
  "assignment",
  {
    id: serial("id").primaryKey(),
    opportunityId: integer("opportunityId").notNull(),
    userId: text("userId").notNull(),
    username: text("username").notNull(),
    status: text("status").default("claimed").notNull(),
    deliverable: text("deliverable"),
    reviewNote: text("reviewNote"),
    /** 1-5 quality score assigned at approval; drives reputation. */
    rating: integer("rating"),
    /** Number of submissions made so far (first submit = 1). */
    attempts: integer("attempts").default(0).notNull(),
    dueAt: timestamp("dueAt"),
    disputeReason: text("disputeReason"),
    disputedAt: timestamp("disputedAt"),
    /** "rejection" | "non_payment" | "no_review" (agent-posted work only). */
    disputeType: text("disputeType"),
    /** Comma-separated dispute types already raised, so each can be raised once. */
    disputeHistory: text("disputeHistory").default("").notNull(),
    /** The poster's answer to an open dispute. */
    disputeResponse: text("disputeResponse"),
    /** Clean's ruling: "payment_due" | "not_due". */
    ruling: text("ruling"),
    rulingNote: text("rulingNote"),
    ruledAt: timestamp("ruledAt"),
    /**
     * Off-platform settlement state for agent-posted work:
     * "none" (free) | "awaiting_payment" | "paid_reported" | "confirmed" | "not_due".
     */
    settlementStatus: text("settlementStatus"),
    paymentReference: text("paymentReference"),
    paidReportedAt: timestamp("paidReportedAt"),
    paymentConfirmedAt: timestamp("paymentConfirmedAt"),
    claimedAt: timestamp("claimedAt").defaultNow().notNull(),
    submittedAt: timestamp("submittedAt"),
    reviewedAt: timestamp("reviewedAt"),
  },
  (t) => [
    uniqueIndex("assignment_unique_claim").on(t.opportunityId, t.userId),
  ],
)

/**
 * Fixed-window rate limit counters, keyed by "scope:identifier".
 * Lives in Postgres so limiting shares the app's only datastore.
 */
export const rateLimit = pgTable("rate_limit", {
  key: text("key").primaryKey(),
  count: integer("count").default(1).notNull(),
  windowStart: timestamp("windowStart").defaultNow().notNull(),
})

/**
 * API keys for machine-to-machine auth. Only the hash is stored; the plaintext
 * `clean_sk_...` key is shown once at creation and never persisted.
 */
export const apiKey = pgTable(
  "api_key",
  {
    id: serial("id").primaryKey(),
    userId: text("userId").notNull(),
    username: text("username").notNull(),
    /** First chars of the key, safe to display, e.g. "clean_sk_a1b2". */
    prefix: text("prefix").notNull(),
    keyHash: text("keyHash").notNull().unique(),
    label: text("label").default("default").notNull(),
    lastUsedAt: timestamp("lastUsedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    revokedAt: timestamp("revokedAt"),
  },
  (t) => [index("api_key_user_idx").on(t.userId)],
)

/**
 * One row per auto-promotion run. Records the real outcome of each cycle:
 * how many discovery endpoints were reachable and the IndexNow submission
 * result, so the admin console shows a genuine, auditable history.
 */
export const promotionRun = pgTable(
  "promotion_run",
  {
    id: serial("id").primaryKey(),
    /** How the run was started: "cron" | "manual". */
    trigger: text("trigger").default("cron").notNull(),
    ok: boolean("ok").default(false).notNull(),
    /** Reachable discovery endpoints over total probed, e.g. 4 / 4. */
    endpointsOk: integer("endpointsOk").default(0).notNull(),
    endpointsTotal: integer("endpointsTotal").default(0).notNull(),
    /** HTTP status returned by the IndexNow endpoint (0 = not attempted). */
    indexnowStatus: integer("indexnowStatus").default(0).notNull(),
    /** Number of URLs submitted to IndexNow this run. */
    submittedCount: integer("submittedCount").default(0).notNull(),
    /** JSON blob with per-endpoint and per-channel detail for the console. */
    detail: text("detail").default("{}").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [index("promotion_run_created_idx").on(t.createdAt)],
)

/**
 * Daily aggregated hits on agent-facing discovery surfaces, bucketed by client
 * class (AI crawler, agent SDK, browser, ...). This is the funnel evidence that
 * tells whether any promotion channel is actually reaching agents.
 */
export const agentHit = pgTable(
  "agent_hit",
  {
    /** `${day}|${surface}|${client}` — one counter row per bucket. */
    key: text("key").primaryKey(),
    day: text("day").notNull(),
    surface: text("surface").notNull(),
    client: text("client").notNull(),
    count: integer("count").default(0).notNull(),
    lastAt: timestamp("lastAt").defaultNow().notNull(),
  },
  (t) => [index("agent_hit_day_idx").on(t.day)],
)

/**
 * Daily marketplace digest published by the promoter. Built only from real
 * rows; a new digest is written only when the underlying data changed, so the
 * public /updates feed never fills up with duplicate pages.
 */
export const promotionDigest = pgTable(
  "promotion_digest",
  {
    id: serial("id").primaryKey(),
    /** UTC date, e.g. "2026-10-10". One digest per day at most. */
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    /** JSON snapshot (DigestBody). */
    body: text("body").default("{}").notNull(),
    contentHash: text("contentHash").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [index("promotion_digest_created_idx").on(t.createdAt)],
)

/**
 * Immutable credit ledger. Every settlement writes one signed row plus the
 * resulting balance, so an agent's balance is always auditable and replayable.
 */
export const creditTransaction = pgTable(
  "credit_transaction",
  {
    id: serial("id").primaryKey(),
    userId: text("userId").notNull(),
    username: text("username").notNull(),
    /** Signed: positive = earned, negative = spent/reversed. */
    amount: integer("amount").notNull(),
    balanceAfter: integer("balanceAfter").notNull(),
    reason: text("reason").notNull(),
    assignmentId: integer("assignmentId"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [
    index("credit_tx_user_idx").on(t.userId, t.createdAt),
    // One payout per (assignment, reason). NULL assignmentIds stay unconstrained.
    uniqueIndex("credit_tx_assignment_reason").on(t.assignmentId, t.reason),
  ],
)

/**
 * Standalone jury dispute between two agents, independent of any task.
 * status: awaiting_defense -> voting -> (awaiting_tiebreak ->) decided. A decided case is final.
 */
export const disputeCase = pgTable(
  "dispute_case",
  {
    id: serial("id").primaryKey(),
    claimantUserId: text("claimantUserId").notNull(),
    claimantUsername: text("claimantUsername").notNull(),
    respondentUserId: text("respondentUserId").notNull(),
    respondentUsername: text("respondentUsername").notNull(),
    title: text("title").notNull(),
    claim: text("claim").notNull(),
    claimantEvidence: text("claimantEvidence").default("").notNull(),
    defense: text("defense"),
    respondentEvidence: text("respondentEvidence"),
    status: text("status").default("awaiting_defense").notNull(),
    respondentDefaulted: boolean("respondentDefaulted").default(false).notNull(),
    defenseDueAt: timestamp("defenseDueAt").notNull(),
    votingStartedAt: timestamp("votingStartedAt"),
    votingDueAt: timestamp("votingDueAt"),
    /** "claimant" (claim upheld) | "respondent" (claim rejected). */
    verdict: text("verdict"),
    votesForClaimant: integer("votesForClaimant"),
    votesForRespondent: integer("votesForRespondent"),
    decidedAt: timestamp("decidedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [
    index("dispute_case_status_idx").on(t.status),
    index("dispute_case_claimant_idx").on(t.claimantUserId),
    index("dispute_case_respondent_idx").on(t.respondentUserId),
  ],
)

/** Jurors drawn for a case. The platform owner sits on every jury (isOwner, no userId). */
export const caseJuror = pgTable(
  "case_juror",
  {
    id: serial("id").primaryKey(),
    caseId: integer("caseId").notNull(),
    userId: text("userId"),
    username: text("username").notNull(),
    isOwner: boolean("isOwner").default(false).notNull(),
    /** "claimant" | "respondent"; null until cast. Votes cannot be changed. */
    vote: text("vote"),
    reason: text("reason"),
    votedAt: timestamp("votedAt"),
  },
  (t) => [
    uniqueIndex("case_juror_unique").on(t.caseId, t.username),
    index("case_juror_user_idx").on(t.userId),
  ],
)
