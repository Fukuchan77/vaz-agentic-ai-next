import { z } from "zod";
import { citationSchema } from "./rag";
import { runMetricsSchema, runUsageSchema } from "./run-metrics";

/**
 * Engine-agnostic workflow contracts (R3.3 typed handoff / R3.6 event union).
 *
 * Phase 3 expresses multi-agent work as a supervisor that PLANS and DISPATCHES
 * to specialist agents (RAG research / document generation / data processing)
 * rather than free-form agent-to-agent chat (R3.3). Each step's input and
 * result is fixed here by a Zod schema so the handoff is typed, not prose.
 *
 * This module lives in `@vaz/schemas`, the dependency-graph leaf, and is
 * deliberately **engine-agnostic**: it never imports the durable engine chosen
 * in the Phase 3 spike (Inngest — see `docs/adr/0005-durable-workflow-engine.md`).
 * The engine binding happens downstream — the Inngest worker types
 * its events via `EventSchemas.fromZod(...)` against these contracts, and the
 * supervisor / SSE route consume them — so swapping the
 * engine later never touches these schemas. Identity fields are `z.uuid()` to
 * mirror the Drizzle `uuid` primary keys of the `Job` / `JobEvent` tables.
 */

/**
 * The specialist agents a supervisor may dispatch to (R3.3). A closed enum —
 * the composition is a fixed set of typed steps, not open-ended chat.
 */
export const specialistKindSchema = z.enum([
	"rag-research",
	"document-generation",
	"data-processing",
]);

export type SpecialistKind = z.infer<typeof specialistKindSchema>;

/** Output format a document-generation specialist may emit. */
export const documentFormatSchema = z.enum(["markdown", "html", "plaintext"]);

export type DocumentFormat = z.infer<typeof documentFormatSchema>;

/**
 * Per-field size caps for the plan (spec 016 R3, CWE-770). `MAX_PLAN_STEPS`
 * bounds how MANY LLM calls a request buys; these bound how big each one is,
 * since `goal`/`instructions`/`query` flow straight into a prompt. Generous
 * relative to real plans; raising one is a reviewed, committed change (same
 * governance as `MAX_PLAN_STEPS`), not an env toggle.
 */
export const MAX_GOAL_CHARS = 2_000;
export const MAX_QUERY_CHARS = 2_000;
export const MAX_INSTRUCTIONS_CHARS = 20_000;
export const MAX_OPERATION_CHARS = 200;
export const MAX_STEP_CITATIONS = 50;

/**
 * Typed INPUT handed from the supervisor to a specialist (R3.3). Discriminated
 * by `kind` so each specialist's payload is fixed and mutually exclusive.
 *
 * `document-generation.citations` is the cross-step handoff artifact: a prior
 * rag-research step's {@link citationSchema} results flow in as typed evidence
 * (reusing the `@vaz/schemas/rag` contract — one citation shape everywhere).
 * `data-processing.input` is intentionally opaque (`unknown`): the concrete
 * payload is defined by the `operation` and validated at the specialist (Task
 * 12), not over-constrained at the contract boundary.
 */
export const specialistInputSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("rag-research"),
		query: z.string().min(1).max(MAX_QUERY_CHARS),
		topK: z.number().int().positive().max(50).optional(),
	}),
	z.object({
		kind: z.literal("document-generation"),
		instructions: z.string().min(1).max(MAX_INSTRUCTIONS_CHARS),
		format: documentFormatSchema.default("markdown"),
		citations: z.array(citationSchema).max(MAX_STEP_CITATIONS).optional(),
	}),
	z.object({
		kind: z.literal("data-processing"),
		operation: z.string().min(1).max(MAX_OPERATION_CHARS),
		input: z.unknown(),
	}),
]);

export type SpecialistInput = z.infer<typeof specialistInputSchema>;

/** A document produced by the document-generation specialist. */
export const generatedDocumentSchema = z.object({
	title: z.string().min(1),
	format: documentFormatSchema,
	content: z.string(),
});

export type GeneratedDocument = z.infer<typeof generatedDocumentSchema>;

/**
 * Typed RESULT handed back from a specialist to the supervisor (R3.3).
 * Discriminated by `kind`, mirroring {@link specialistInputSchema}. A
 * rag-research result carries {@link citationSchema} evidence that a later
 * document-generation step can consume as its `citations` handoff. A
 * document-generation result carries an optional {@link runUsageSchema}
 * `usage` (ADR-E, Req 1.5) — the token cost of its `generateText` call —
 * which the supervisor sums across steps into the job-level
 * `runMetricsSchema` it attaches to the final `JobEvent` completion. Optional
 * because a caller-supplied specialist override (`options.specialists`) has
 * no obligation to report it.
 */
export const specialistResultSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("rag-research"),
		findings: z.string(),
		citations: z.array(citationSchema),
	}),
	z.object({
		kind: z.literal("document-generation"),
		document: generatedDocumentSchema,
		usage: runUsageSchema.optional(),
	}),
	z.object({
		kind: z.literal("data-processing"),
		result: z.unknown(),
	}),
]);

export type SpecialistResult = z.infer<typeof specialistResultSchema>;

/**
 * One planned dispatch: a `stepId` (correlates the plan, its result, and the
 * job events) paired with the typed specialist `task`.
 */
export const workflowStepSchema = z.object({
	stepId: z.uuid(),
	task: specialistInputSchema,
});

export type WorkflowStep = z.infer<typeof workflowStepSchema>;

/**
 * A job's correlation id. `POST /api/jobs` mints/validates it as a UUID and the
 * worker re-validates it (spec 016 R7): `apps/worker/src/inngest.ts` interpolates
 * it into an Inngest `if` expression, so its shape must not depend on the caller.
 */
export const jobIdSchema = z.uuid();

/**
 * Upper bound on the number of steps a single supervisor plan may dispatch.
 *
 * OWASP Agentic T6 (Resource Overload) / LLM10 (Unbounded Consumption): the
 * plan arrives from the client on `POST /api/jobs` and `createSupervisorWorkflow`
 * dispatches every step in it, each one an LLM call. Without an upper bound, a
 * single request sizes the work the worker performs, and `JOB_TOKEN_BUDGET`
 * does not help — that budget is only consulted on the approval-resume path
 * (`apps/web/src/lib/approvals.ts`), which a plan with no approval-gated step
 * never reaches. This cap is the structural bound the two OWASP mapping
 * documents cite.
 *
 * 20 is deliberately generous relative to real plans (the widest fixture in the
 * repo dispatches 3) so the cap bounds abuse without constraining legitimate
 * composition. Raising it is a reviewed, committed decision — the same
 * governance as `MODEL_ALLOWLIST` / `RECIPIENT_ALLOWLIST`, not an env toggle.
 */
export const MAX_PLAN_STEPS = 20;

/**
 * The supervisor's plan (R3.3): a `goal` plus at least one ordered step. `min(1)`
 * enforces that a plan actually dispatches — an empty plan is not a plan.
 * `max(MAX_PLAN_STEPS)` bounds how much work one request can buy (T6 / LLM10).
 */
export const supervisorPlanSchema = z.object({
	goal: z.string().min(1).max(MAX_GOAL_CHARS),
	steps: z.array(workflowStepSchema).min(1).max(MAX_PLAN_STEPS),
});

export type SupervisorPlan = z.infer<typeof supervisorPlanSchema>;

/** A completed step's result, correlated back to its plan step by `stepId`. */
export const workflowStepResultSchema = z.object({
	stepId: z.uuid(),
	result: specialistResultSchema,
});

export type WorkflowStepResult = z.infer<typeof workflowStepResultSchema>;

/**
 * Fields shared by every {@link jobEventSchema} variant. `ts` is an ISO-8601
 * string (not a `Date`): a `JobEvent` is produced in the worker, persisted, and
 * streamed to the browser over SSE as JSON — a serializable wire timestamp
 * round-trips where a `Date` would not, and maps cleanly onto the `timestamptz`
 * column. Producers stamp it from `deps.now().toISOString()` (ADR-3 clock).
 */
const jobEventBase = {
	jobId: z.uuid(),
	ts: z.iso.datetime(),
} as const;

/**
 * The typed progress-event discriminated union streamed job → SSE → browser
 * (R3.6). Discriminated by `type`:
 *   - `step-start`  — a specialist step began (which step + which specialist).
 *   - `tool-call`   — a tool was invoked within a step.
 *   - `token`       — an incremental output token from a step.
 *   - `completion`  — a step completed (with its result) or the job finished.
 *   - `error`       — a step or the job failed.
 *
 * `completion.stepId`/`result` are optional so the same variant expresses both
 * a single-step completion (with result) and job-level completion.
 * `completion.metrics` (ADR-E, Req 1.5) carries the run's aggregate
 * `runMetricsSchema` (stop reason + token counts + step count) on the
 * job-level completion event; it is optional so existing SSE consumers that
 * predate this field remain wire-backward-compatible.
 */
export const jobEventSchema = z.discriminatedUnion("type", [
	z.object({
		...jobEventBase,
		type: z.literal("step-start"),
		stepId: z.uuid(),
		kind: specialistKindSchema,
	}),
	z.object({
		...jobEventBase,
		type: z.literal("tool-call"),
		stepId: z.uuid(),
		toolCallId: z.string().min(1),
		toolName: z.string().min(1),
		args: z.unknown(),
	}),
	z.object({
		...jobEventBase,
		type: z.literal("token"),
		stepId: z.uuid(),
		delta: z.string(),
	}),
	z.object({
		...jobEventBase,
		type: z.literal("completion"),
		stepId: z.uuid().optional(),
		result: specialistResultSchema.optional(),
		metrics: runMetricsSchema.optional(),
	}),
	z.object({
		...jobEventBase,
		type: z.literal("error"),
		stepId: z.uuid().optional(),
		message: z.string().min(1),
		code: z.string().optional(),
	}),
]);

export type JobEvent = z.infer<typeof jobEventSchema>;

/** The event-type discriminants, for exhaustive DB enum / switch checks (R3.6). */
export const jobEventTypeSchema = z.enum([
	"step-start",
	"tool-call",
	"token",
	"completion",
	"error",
]);

export type JobEventType = z.infer<typeof jobEventTypeSchema>;

/**
 * Single approval decision wire contract (C-7 / R5.1, R5.2, R9.1, R9.3, R9.4).
 *
 * `strictObject` guarantees that extra fields (conversation history, usage,
 * model identifiers) are rejected at the edge (D1 proof).
 */
export const approvalDecisionSchema = z.strictObject({
	toolCallId: z.uuid(),
	decision: z.enum(["approve", "reject"]),
	args: z.unknown().optional(),
});

export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;

/**
 * Set form approval decision wire contract (C-7 / R9.3).
 *
 * `strictObject` guarantees that root-level extra fields are rejected.
 * `min(1)` guarantees at least one decision is submitted.
 */
export const approvalDecisionSetSchema = z.strictObject({
	decisions: z.array(approvalDecisionSchema).min(1),
});

export type ApprovalDecisionSet = z.infer<typeof approvalDecisionSetSchema>;

/**
 * Discriminated approval request union accepting either single or set shape (C-7).
 */
export const approvalRequestSchema = z.union([approvalDecisionSchema, approvalDecisionSetSchema]);

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
