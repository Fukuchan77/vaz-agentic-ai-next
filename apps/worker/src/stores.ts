import { auditLog, job, jobEvent, jobStep } from "@vaz/db/schema";
import type { AuditEntry } from "@vaz/schemas/deps";
import type { JobStatus, JobSummary } from "@vaz/schemas/jobs";
import { type JobEvent, jobEventSchema } from "@vaz/schemas/workflows";
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { AuditLogStore } from "./audit";
import type { JobEventStore } from "./events";

/**
 * `apps/worker` Postgres-backed persistence stores.
 *
 * Concrete Drizzle implementations of the injected ports defined in `events.ts`
 * ({@link JobEventStore}) and `audit.ts` ({@link AuditLogStore}), writing into
 * the Phase-3 tables (`job_event` / `audit_log`). Like `@vaz/rag`'s
 * `createDrizzle*Store`, `db` is any PostgreSQL Drizzle client
 * (`PgDatabase<PgQueryResultHKT>`, driver-agnostic) — the concrete `pg` pool +
 * `drizzle(...)` instance is created and injected at the container edge (Task
 * 13.9). The row mappers are pure and exported for direct testing; errors
 * propagate to the sink layer, which owns fail-soft (events) vs fail-loud (audit).
 */

/** Row written to `job_event`: base fields become columns; the rest is jsonb. */
export interface JobEventRow {
	jobId: string;
	type: JobEvent["type"];
	ts: Date;
	payload: Record<string, unknown>;
}

/**
 * Map a {@link JobEvent} to its `job_event` row. `jobId` / `type` are columns and
 * the ISO `ts` becomes a `Date` (timestamptz); every remaining discriminant
 * field (stepId / kind / result / toolName / delta / message …) is carried in
 * the jsonb `payload`, so the full union round-trips.
 */
export function toJobEventRow(event: JobEvent): JobEventRow {
	const { jobId, ts, type, ...payload } = event;
	return { jobId, type, ts: new Date(ts), payload };
}

/** Row written to `audit_log` (mirrors {@link AuditEntry} 1:1). */
export interface AuditLogRow {
	jobId: string | null;
	userId: string | null;
	tool: string;
	args: unknown;
	ts: Date;
}

/** Map an {@link AuditEntry} to its `audit_log` row (args persisted here). */
export function toAuditLogRow(entry: AuditEntry): AuditLogRow {
	return {
		jobId: entry.jobId,
		userId: entry.userId,
		tool: entry.tool,
		args: entry.args,
		ts: entry.ts,
	};
}

/** Drizzle-backed {@link JobEventStore}: appends one `job_event` row per event. */
export function createJobEventStore(db: PgDatabase<PgQueryResultHKT>): JobEventStore {
	return {
		async append(event) {
			await db.insert(jobEvent).values(toJobEventRow(event));
		},
	};
}

/** Drizzle-backed {@link AuditLogStore}: inserts one `audit_log` row per tool exec. */
export function createAuditLogStore(db: PgDatabase<PgQueryResultHKT>): AuditLogStore {
	return {
		async insert(entry) {
			await db.insert(auditLog).values(toAuditLogRow(entry));
		},
	};
}

/** A job row to persist at run start. `status` defaults to `"running"`. */
export interface JobInsert {
	id: string;
	userId: string | null;
	workflow: string;
}

/**
 * Job ownership persistence + lookup. `job.userId` has
 * existed but was never written to, so `apps/web`'s approve/stream
 * routes had no way to verify a caller owns the job they are acting on. `insert`
 * is called once at {@link runJob}'s start (`apps/worker/src/main.ts`);
 * `findOwnerUserId` is the read side those routes call.
 */
/**
 * Ownership lookup result. `found: false` means no `job` row exists yet for
 * this id (unknown id, or the race window before `runJob`'s insert has run) —
 * callers MUST NOT treat this the same as "found, no owner" (an intentionally
 * accepted anonymous submission): the former is not itself an authorization
 * boundary, the latter is a real "not found" (adversarial-review fix for the
 * approve/stream routes' null-owner TOCTOU gap).
 */
export interface JobOwnerLookup {
	found: boolean;
	userId: string | null;
}

export interface JobStore {
	insert(row: JobInsert): Promise<void>;
	findOwnerUserId(jobId: string): Promise<JobOwnerLookup>;
	/** Move a job to `status`. A `completed` or `failed` job never changes again. */
	setStatus(jobId: string, status: JobStatus): Promise<void>;
}

/** Read side used by `apps/web`: job list / detail and the event history. */
export interface JobReadStore {
	/** Newest first. `userId: null` lists only jobs that have no owner. */
	list(userId: string | null, limit: number): Promise<JobSummary[]>;
	find(jobId: string): Promise<JobSummary | null>;
	/** Steps that are waiting for an approval decision. */
	pendingStepIds(jobId: string): Promise<string[]>;
	/** Stored events, oldest first. Rows that no longer parse are skipped. */
	events(jobId: string): Promise<JobEvent[]>;
}

/* -------------------------------------------------------------------------- */
/* JobStepStore — pending set + observed usage (D5 / C-9)             */
/* -------------------------------------------------------------------------- */

/**
 * Port for the `job_step` table: atomic pending-set management and observed
 * token-usage recording (D5). Three responsibilities:
 *
 * - {@link registerPending}: mark a step as needing approval before it runs.
 *   Idempotent (`ON CONFLICT DO NOTHING`) — Inngest replays the function body
 *   on retries and on resume, so the same `stepId` may be registered twice.
 *
 * - {@link recordStepUsage}: write the observed `totalTokens` for a completed
 *   step as an absolute value (not an increment). Idempotent via upsert — a
 *   replay of the same step always overwrites, never double-counts.
 *
 * - {@link claimPending}: single-transaction, all-or-nothing consume-once gate
 *   over the caller's requested `stepIds` (adversarial-review fix).
 *   Reads `sum(total_tokens)` for the job then UPDATE-WHERE-pending-AND-in-set
 *   sets `approval_state = 'consumed'` and `consumed_at = at`. If the number of
 *   rows actually updated is less than `stepIds.length` (some id was unknown /
 *   already consumed / in-flight), the transaction is rolled back — nothing is
 *   left consumed — and the mismatch is surfaced to the caller as the true
 *   (partial) `rowCount`, so a caller can enforce "reject the whole set" by
 *   comparing `rowCount !== stepIds.length` (D2 / D5). The cumulative
 *   `totalTokens` lets the caller enforce a token budget in the same
 *   round-trip (D3). `consumed` → `pending` is intentionally absent:
 *   the API has no method to reverse a claim.
 */
export interface JobStepStore {
	/**
	 * Register `stepId` as approval-pending for `jobId`. Idempotent: a second
	 * call for the same `(jobId, stepId)` is a safe no-op (`ON CONFLICT DO
	 * NOTHING`), so Inngest function-body replays never violate the composite PK.
	 */
	registerPending(jobId: string, stepId: string, at: Date): Promise<void>;

	/**
	 * Upsert the observed `totalTokens` for `(jobId, stepId)` as an absolute
	 * value. On conflict (the row already exists from `registerPending`), SET
	 * `total_tokens` to the supplied count — never increment. A replay of the
	 * same specialist run therefore writes the same count, not double.
	 */
	recordStepUsage(jobId: string, stepId: string, totalTokens: number): Promise<void>;

	/**
	 * Atomically consume the requested `stepIds` for `jobId` in one transaction,
	 * all-or-nothing (D5):
	 *   1. Read `sum(total_tokens)` for the job and expose it as the budget-gate
	 *      signal (D3).
	 *   2. UPDATE rows WHERE `step_id = ANY(stepIds)` AND `approval_state =
	 *      'pending'` → `'consumed'`, setting `consumed_at = at` (injected, NOT
	 *      SQL `now()`).
	 *   3. If the number of rows updated is less than `stepIds.length` — some
	 *      requested id was unknown, already consumed, or in-flight — the
	 *      transaction is rolled back (nothing is left consumed) and the actual
	 *      matched count is returned, NOT `stepIds.length`.
	 *   4. Return `{ rowCount, totalTokens }`:
	 *      - `rowCount`: rows actually matched/updated. `rowCount ===
	 *        stepIds.length` is the caller's signal for "fully claimed";
	 *        anything less (including 0) means the whole set must be rejected.
	 *      - `totalTokens`: cumulative spend for the job (sum of all rows for
	 *        `jobId`, independent of which steps were just consumed).
	 *
	 * NOTE: the budget check and the 429 / 202 decision MUST be made by the
	 * caller AFTER the claim commits — the rows are consumed when the full set
	 * matched, regardless of whether the budget was then found exceeded. This
	 * ensures a budget-blocked caller cannot replay the same approval target.
	 *
	 * `consumed` → `pending` reversal is not provided: once claimed, a step
	 * is permanently consumed (D5 atomicity constraint).
	 *
	 * `stepIds` empty is a no-op that returns `{ rowCount: 0, totalTokens: 0 }`
	 * without touching the DB (defensive; the wire schema requires at least
	 * one decision, so this should not occur in practice).
	 */
	claimPending(
		jobId: string,
		stepIds: readonly string[],
		at: Date,
	): Promise<{ rowCount: number; totalTokens: number }>;
}

/**
 * Internal sentinel thrown inside {@link createJobStepStore}'s `claimPending`
 * transaction to force a ROLLBACK when fewer rows matched than were
 * requested. Never escapes `claimPending` — caught and translated into the
 * partial `{ rowCount, totalTokens }` result.
 */
class ClaimMismatchError extends Error {
	rowCount: number;
	totalTokens: number;

	constructor(rowCount: number, totalTokens: number) {
		super("claimPending: partial match — rolling back");
		this.rowCount = rowCount;
		this.totalTokens = totalTokens;
	}
}

/** Drizzle-backed {@link JobStepStore} over the `job_step` table. */
export function createJobStepStore(db: PgDatabase<PgQueryResultHKT>): JobStepStore {
	return {
		async registerPending(jobId, stepId, at) {
			await db
				.insert(jobStep)
				.values({ jobId, stepId, approvalState: "pending", createdAt: at })
				.onConflictDoNothing();
		},

		async recordStepUsage(jobId, stepId, totalTokens) {
			await db
				.insert(jobStep)
				.values({ jobId, stepId, totalTokens })
				.onConflictDoUpdate({
					target: [jobStep.jobId, jobStep.stepId],
					set: { totalTokens },
				});
		},

		async claimPending(jobId, stepIds, at) {
			if (stepIds.length === 0) {
				// Defensive no-op: the wire schema (`approvalDecisionSetSchema.min(1)`)
				// guarantees this doesn't happen in practice, but an empty `IN ()`
				// is invalid SQL, so short-circuit before starting a transaction.
				return { rowCount: 0, totalTokens: 0 };
			}
			try {
				return await db.transaction(async (tx) => {
					// Step 1: read the cumulative token spend for this job. Exposed to the
					// caller as the budget-gate signal (D3).
					const sumRows = await tx
						.select({ total: sql<string | null>`sum(${jobStep.totalTokens})` })
						.from(jobStep)
						.where(eq(jobStep.jobId, jobId));
					// `sum(integer)` is `bigint`, which node-postgres returns as a string
					// (the `sql<…>` generic only annotates the type) — coerce so callers get the
					// `number` the port promises.
					const totalTokens = Number(sumRows[0]?.total ?? 0);

					// Step 2: conditionally UPDATE only the requested, still-pending rows.
					// `consumed_at` is the injected `at` — never SQL `now()` — so the
					// timestamp is deterministic and testable without mocking the clock.
					const result = await tx
						.update(jobStep)
						.set({ approvalState: "consumed", consumedAt: at })
						.where(
							and(
								eq(jobStep.jobId, jobId),
								inArray(jobStep.stepId, stepIds),
								eq(jobStep.approvalState, "pending"),
							),
						);

					// Drizzle's pg driver sets `rowCount` on the raw result; fall back to
					// 0 when the adapter returns a plain object without it.
					const rowCount = (result as { rowCount?: number }).rowCount ?? 0;

					// all-or-nothing: if fewer rows matched than requested, throw
					// to force a ROLLBACK — nothing stays consumed for a mismatched set —
					// and surface the true (partial) count to the caller instead of
					// silently reporting success.
					if (rowCount !== stepIds.length) {
						throw new ClaimMismatchError(rowCount, totalTokens);
					}

					return { rowCount, totalTokens };
				});
			} catch (error) {
				if (error instanceof ClaimMismatchError) {
					return { rowCount: error.rowCount, totalTokens: error.totalTokens };
				}
				throw error;
			}
		},
	};
}

/** Drizzle-backed {@link JobStore} over the `job` table. */
export function createJobStore(db: PgDatabase<PgQueryResultHKT>): JobStore {
	return {
		async insert({ id, userId, workflow }) {
			// Idempotent: `runJob` is the Inngest function body, so this re-runs on
			// every retry (retries: 3) and on resume after an approval
			// `waitForEvent`. A plain insert would hit `job.id`'s PK on the second
			// run and fail-loud — permanently breaking retries and the HITL resume
			// flow. `onConflictDoNothing` makes the replayed insert a safe no-op;
			// a genuine failure (e.g. the DB is down) still throws.
			await db
				.insert(job)
				.values({ id, userId, workflow, status: "running" })
				// Target the id PK explicitly: only a replayed same-job insert is a
				// no-op; a future unique constraint's conflict is NOT silently swallowed.
				.onConflictDoNothing({ target: job.id });
		},
		async findOwnerUserId(jobId) {
			const rows = await db
				.select({ userId: job.userId })
				.from(job)
				.where(eq(job.id, jobId))
				.limit(1);
			if (rows.length === 0) {
				return { found: false, userId: null };
			}
			return { found: true, userId: rows[0].userId };
		},
		async setStatus(jobId, status) {
			await db
				.update(job)
				.set({ status })
				.where(and(eq(job.id, jobId), notInArray(job.status, ["completed", "failed"])));
		},
	};
}

const summaryColumns = { id: job.id, status: job.status, createdAt: job.createdAt };

function toJobSummary(row: { id: string; status: JobStatus; createdAt: Date }): JobSummary {
	return { id: row.id, status: row.status, createdAt: row.createdAt.toISOString() };
}

/** Drizzle-backed {@link JobReadStore}. */
export function createJobReadStore(db: PgDatabase<PgQueryResultHKT>): JobReadStore {
	return {
		async list(userId, limit) {
			const rows = await db
				.select(summaryColumns)
				.from(job)
				.where(userId === null ? isNull(job.userId) : eq(job.userId, userId))
				.orderBy(desc(job.createdAt))
				.limit(limit);
			return rows.map(toJobSummary);
		},
		async find(jobId) {
			const rows = await db.select(summaryColumns).from(job).where(eq(job.id, jobId)).limit(1);
			return rows[0] ? toJobSummary(rows[0]) : null;
		},
		async pendingStepIds(jobId) {
			const rows = await db
				.select({ stepId: jobStep.stepId })
				.from(jobStep)
				.where(and(eq(jobStep.jobId, jobId), eq(jobStep.approvalState, "pending")));
			return rows.map((row) => row.stepId);
		},
		async events(jobId) {
			const rows = await db
				.select({ type: jobEvent.type, ts: jobEvent.ts, payload: jobEvent.payload })
				.from(jobEvent)
				.where(eq(jobEvent.jobId, jobId))
				.orderBy(asc(jobEvent.ts));
			return rows.flatMap((row) => {
				const parsed = jobEventSchema.safeParse({
					...(row.payload as Record<string, unknown> | null),
					jobId,
					type: row.type,
					ts: row.ts.toISOString(),
				});
				return parsed.success ? [parsed.data] : [];
			});
		},
	};
}
