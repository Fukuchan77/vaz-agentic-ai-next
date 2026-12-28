import {
	type CreateSupervisorWorkflowOptions,
	createSupervisorWorkflow,
	type JobEventSink,
	type WorkflowStepRunner,
} from "@vaz/agents/supervisor";
import { createConsoleLogger } from "@vaz/config/logger";
import type { AgentDeps, AuditSink, Logger } from "@vaz/schemas/deps";
import { parseAiEnv } from "@vaz/schemas/env";
import {
	jobIdSchema,
	type SpecialistKind,
	type SupervisorPlan,
	supervisorPlanSchema,
	type WorkflowStepResult,
} from "@vaz/schemas/workflows";
import type { JobStepStore, JobStore } from "./stores";

/**
 * `apps/worker` — the long-running Node 26 worker entry.
 *
 * WHAT THIS OWNS: the engine's worker entry (job function registration + step
 * execution), the web↔worker submission split, and OTel span attribution
 * (jobId / userId / agent name) around every job and step.
 *
 * ENGINE-AGNOSTIC (spike §9/§10). The Phase 3 spike selected **Inngest**
 * (`docs/adr/0005-durable-workflow-engine.md`), but — exactly like the supervisor —
 * this module never imports the engine SDK. Durability arrives through the
 * {@link WorkflowStepRunner} port (Inngest `step.run` satisfies it structurally)
 * and the engine itself through the {@link DurableEngine} seam (matching
 * Inngest's `createFunction` / `send`). The concrete `new Inngest(...)` client,
 * the `inngest` dependency, and the Connect bootstrap are provisioned at the
 * container edge where the engine is actually runnable — live durability
 * (restart-crossing, day-later approval) is proven by the durable E2E.
 * Swapping the engine never touches this file.
 *
 * Runtime concerns are injected via {@link AgentDeps}. This module is the
 * composition root, so it is the one place that instantiates the real wall
 * clock ({@link buildWorkerDeps}); everything downstream reads `deps.now()`.
 */

/** Inngest event name for job submission (web → engine → worker). */
export const JOB_REQUESTED_EVENT = "job/requested" as const;

/** Inngest event name for an approval decision (web approval UI → engine → resume). */
export const APPROVAL_EVENT = "job/approval" as const;

/** Default approval-wait window (: a job may be approved the next day). */
export const DEFAULT_APPROVAL_TIMEOUT = "7d" as const;

/**
 * Durable job function config. `retries: 3` mirrors the spike sketch (§3); the
 * engine owns retry/resume, so a specialist failure simply rejects the step.
 */
export const JOB_FUNCTION_CONFIG = { id: "run-job", retries: 3 } as const;

/**
 * The worker's event payload (typed handoff): a durable `jobId`, the
 * submitting `userId` (null when unauthenticated — auth lands in Phase 5), and
 * the supervisor {@link SupervisorPlan} to dispatch. Kept as the worker-side
 * contract here; `POST /api/jobs` validates the web-side submission.
 */
export interface JobRequest {
	jobId: string;
	userId: string | null;
	plan: SupervisorPlan;
}

/* -------------------------------------------------------------------------- */
/* OTel span seam                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Minimal OTel-shaped span. Kept structural (like the engine seam) so this
 * module needs no `@opentelemetry/api` dependency: the container edge (Task
 * 13.5) adapts a real OTel `Span` — `setAttribute` / `recordException` /
 * `setStatus(ERROR)` / `end` map 1:1.
 */
export interface WorkerSpan {
	setAttribute(key: string, value: string | number | boolean): void;
	recordException(error: unknown): void;
	/** Mark the span failed (maps to OTel `setStatus({ code: ERROR, message })`). */
	setError(message: string): void;
	end(): void;
}

/** Span factory seam. Default is {@link noopTracer}; the container edge injects OTel. */
export interface WorkerTracer {
	startSpan(name: string, attributes?: Record<string, string | number | boolean>): WorkerSpan;
}

const noopSpan: WorkerSpan = {
	setAttribute() {},
	recordException() {},
	setError() {},
	end() {},
};

/** No-op tracer: the default when no OTel tracer is injected (fail-soft). */
export const noopTracer: WorkerTracer = { startSpan: () => noopSpan };

/* -------------------------------------------------------------------------- */
/* Durable engine seam (Inngest, structural)                                  */
/* -------------------------------------------------------------------------- */

/** Handler context the engine supplies per job (Inngest `{ event, step }`). */
export interface JobFunctionContext {
	event: { data: JobRequest };
	/** Durable step port — Inngest `step.run(id, fn)` satisfies this. */
	step: WorkflowStepRunner;
	/**
	 * Durable approval-await (Inngest `step.waitForEvent` adapter). When the
	 * engine supplies it, {@link createJobHandler} uses it as the {@link ApprovalGate}
	 * so a destructive step suspends until an {@link APPROVAL_EVENT} arrives.
	 */
	waitForApproval?: ApprovalGate;
}

/**
 * Structural view of the durable engine (Inngest). The container edge (Task
 * 13.5) passes a real `new Inngest(...)` here; keeping it structural means this
 * module — the anti-lock-in boundary — never imports the SDK.
 */
export interface DurableEngine {
	createFunction(
		config: { id: string; retries?: number },
		trigger: { event: string },
		handler: (ctx: JobFunctionContext) => Promise<WorkflowStepResult[]>,
	): unknown;
	send(payload: {
		name: string;
		data: JobRequest | ApprovalSignal;
		/** Idempotency key (Inngest `EventPayload.id`): re-sending the same id never re-invokes the function. */
		id?: string;
	}): Promise<unknown> | unknown;
}

/* -------------------------------------------------------------------------- */
/* Checkpoint durability + HITL approval                        */
/* -------------------------------------------------------------------------- */

/**
 * An approval decision returned by the {@link ApprovalGate}: `approved` gates
 * the destructive step; optional `args` carries edited tool arguments from the
 * approval UI ("edit arguments"). `null` from the gate means the wait timed
 * out (no decision within the window).
 */
export interface ApprovalDecision {
	approved: boolean;
	args?: unknown;
}

/**
 * Durable approval-await seam (Inngest `step.waitForEvent`, correlated by
 * `jobId`, bounded by `timeout`). Suspends the workflow until an approval event
 * arrives; resolves `null` on timeout. Because the gate is itself run through
 * the checkpointing step port, a resolved decision is memoized — a resume after
 * a restart replays it rather than re-prompting.
 */
export type ApprovalGate = (input: {
	jobId: string;
	stepId: string;
	timeout?: string;
}) => Promise<ApprovalDecision | null>;

/**
 * The approval signal sent from the web approval UI via
 * {@link submitApproval}, resuming the suspended workflow.
 */
export interface ApprovalSignal {
	jobId: string;
	stepId: string;
	approved: boolean;
	args?: unknown;
}

/** Why a step's approval gate denied execution. */
export type ApprovalDeniedReason = "rejected" | "expired" | "misconfigured";

/**
 * Thrown by {@link createDurableStepRunner} when a step requiring approval is
 * not cleared to run: the user rejected it, the wait expired, or no gate was
 * configured (fail-closed). Carries `stepId` + `reason` so the approval UI /
 * job consumer can render a terminal state instead of a generic error.
 */
export class ApprovalDeniedError extends Error {
	readonly stepId: string;
	readonly reason: ApprovalDeniedReason;
	constructor(stepId: string, reason: ApprovalDeniedReason) {
		super(`Approval ${reason} for step "${stepId}".`);
		this.name = "ApprovalDeniedError";
		this.stepId = stepId;
		this.reason = reason;
	}
}

/** In-process step runner: run immediately, no durability (test / no-engine default). */
const DIRECT_STEP_RUNNER: WorkflowStepRunner = { run: (_stepId, fn) => fn() };

/** Options for {@link createDurableStepRunner}. */
export interface CreateDurableStepRunnerOptions {
	jobId: string;
	/** Predicate marking a step destructive → must be approved before it runs. */
	requiresApproval?: (stepId: string) => boolean;
	/** Durable approval-await; required for any step where `requiresApproval` is true. */
	approvalGate?: ApprovalGate;
	/** Approval-wait window (default {@link DEFAULT_APPROVAL_TIMEOUT}). */
	approvalTimeout?: string;
	/**
	 * Optional pending-set store (D5 / C-9). When injected, the runner
	 * calls {@link JobStepStore.registerPending} immediately before awaiting the
	 * approval gate (INV-1 order guarantee). Idempotency is the port's
	 * responsibility (`ON CONFLICT DO NOTHING`); main.ts never guards the call.
	 * Omitting this option is a no-op — existing callers are unaffected.
	 */
	jobStepStore?: JobStepStore;
	/**
	 * Clock for the `at` timestamp passed to {@link JobStepStore.registerPending}
	 * (: never `new Date()` inside a tool/agent/worker path).
	 * Required when `jobStepStore` is injected; ignored otherwise.
	 */
	now?: () => Date;
	/** Records `suspended` while a step waits and `running` once a decision arrives. */
	jobStore?: JobStore;
}

/**
 * Wrap the engine's durable step port so that, before a step flagged by
 * `requiresApproval`, the workflow suspends awaiting approval — and only
 * then runs the checkpointed step. The approval-await is called directly
 * (NOT wrapped in `engineStep.run`): `approvalGate` is itself backed by a
 * durable primitive (Inngest `step.waitForEvent`, keyed by `await-approval:
 * <stepId>` — see `apps/worker/src/inngest.ts`) that the engine memoizes on
 * its own, server-side, by that id. Wrapping it in an outer `engineStep.run`
 * would nest one step call inside another's callback — invalid on the real
 * engine — and would only double a memoization the gate already has. A
 * resume after a worker restart replays the approval decision from the
 * gate's own checkpoint, never re-prompting. Non-flagged steps
 * pass straight through.
 *
 * A granted decision's (possibly edited) `args` ("edit arguments") is
 * threaded into the checkpointed step call so the specialist that actually
 * runs sees the operator's edit, not the original call — see
 * `createSupervisorWorkflow`'s `mergeApprovedArgs`, which is what `fn` closes
 * over here.
 *
 * Fail-closed: a step that requires approval with no `approvalGate` configured is
 * denied ({@link ApprovalDeniedError} `misconfigured`) rather than run unapproved.
 */
export function createDurableStepRunner(
	engineStep: WorkflowStepRunner,
	options: CreateDurableStepRunnerOptions,
): WorkflowStepRunner {
	const {
		jobId,
		requiresApproval,
		approvalGate,
		approvalTimeout = DEFAULT_APPROVAL_TIMEOUT,
		jobStepStore,
		now,
		jobStore,
	} = options;

	return {
		async run<T>(stepId: string, fn: (approvedArgs?: unknown) => Promise<T>): Promise<T> {
			if (requiresApproval?.(stepId)) {
				if (!approvalGate) throw new ApprovalDeniedError(stepId, "misconfigured");
				// Written before registerPending, so nothing is awaited between
				// registering the pending row and opening the gate.
				await jobStore?.setStatus(jobId, "suspended");
				// INV-1: registerPending is called in the same synchronous path,
				// immediately before approvalGate is awaited — no intervening await.
				// Idempotency is the store's responsibility (`ON CONFLICT DO NOTHING`);
				// this call is unconditional so Inngest function-body replays work safely.
				await jobStepStore?.registerPending(jobId, stepId, now?.() ?? new Date());
				const decision = await approvalGate({ jobId, stepId, timeout: approvalTimeout });
				await jobStore?.setStatus(jobId, "running");
				if (decision === null) {
					// Nobody answered: consume the pending row, or the failed job keeps
					// offering an approval that nothing is waiting for.
					await jobStepStore?.claimPending(jobId, [stepId], now?.() ?? new Date());
					throw new ApprovalDeniedError(stepId, "expired");
				}
				if (!decision.approved) throw new ApprovalDeniedError(stepId, "rejected");
				return engineStep.run(stepId, () => fn(decision.args));
			}
			return engineStep.run(stepId, () => fn());
		},
	};
}

/* -------------------------------------------------------------------------- */
/* Deps composition root                                              */
/* -------------------------------------------------------------------------- */

/** Overrides for {@link buildWorkerDeps} — the container supplies db + audit sink. */
export interface BuildWorkerDepsOptions {
	db?: unknown;
	logger?: Logger;
	audit?: AuditSink;
}

/**
 * Build the worker's {@link AgentDeps}. As the composition root, this is the one
 * legitimate place to instantiate the real wall clock (`now: () => new Date()`);
 * downstream tools/agents read `deps.now()` and never call `new Date()`.
 * The DB client and audit sink are injected by the container edge.
 */
export function buildWorkerDeps(options: BuildWorkerDepsOptions = {}): AgentDeps {
	return {
		db: options.db ?? null,
		logger: options.logger ?? createConsoleLogger(),
		now: () => new Date(),
		audit: options.audit,
	};
}

/* -------------------------------------------------------------------------- */
/* Job execution                                                              */
/* -------------------------------------------------------------------------- */

/** Options for {@link runJob}: the durable-step port, event sink, tracer,
 * approval gating, and supervisor overrides (specialists / retrieval
 * / model — test + extension seam). */
export interface RunJobOptions extends CreateSupervisorWorkflowOptions {
	/** OTel tracer for job + step spans (default: {@link noopTracer}). */
	tracer?: WorkerTracer;
	/** Predicate marking a step destructive → suspend for approval before it runs. */
	requiresApproval?: (stepId: string) => boolean;
	/**
	 * Kind-aware alternative to {@link requiresApproval}: marks a step
	 * destructive by its specialist kind rather than an opaque `stepId` the
	 * composition root has no way to resolve at registration time.
	 * `registerJobFunction`/`registerWorker` bind `RunJobOptions` once at boot
	 * (before any `SupervisorPlan` exists), so a boot-time `(stepId) => boolean`
	 * can never depend on what kind of step `stepId` actually is. `runJob`
	 * receives the parsed `plan` per request and resolves this predicate against
	 * each step's kind before falling back to `requiresApproval` — see `runJob`.
	 * Composes with `requiresApproval` (either flags a step, both are checked).
	 */
	requiresApprovalForKind?: (kind: SpecialistKind) => boolean;
	/** Durable approval-await (Inngest `step.waitForEvent`); required for flagged steps. */
	approvalGate?: ApprovalGate;
	/** Approval-wait window (default {@link DEFAULT_APPROVAL_TIMEOUT}). */
	approvalTimeout?: string;
	/**
	 * Persists job ownership (`job.id`/`job.userId`) before dispatch so
	 * `apps/web`'s approve/stream routes can look up who owns a job (Task
	 * 21.3). Optional no-op when omitted (Phase 1/2 callers, and tests, are
	 * unaffected). The insert is idempotent ({@link createJobStore} uses
	 * `onConflictDoNothing`), so an Inngest retry/resume replay of this function
	 * body is a safe no-op; a genuine failure (e.g. the DB is down) still
	 * propagates and the plan is never dispatched (fail-loud).
	 */
	jobStore?: JobStore;
	/**
	 * Optional pending-set + usage store (D5 / C-9, C-11). When injected:
	 * - `registerPending` is called in `createDurableStepRunner` immediately before
	 *   each approval-gated step is suspended (INV-1).
	 * - `recordStepUsage` is called from the instrumented emit on each `completion`
	 *   event that carries a result with a `usage` field.
	 * Omitting is a no-op — existing callers and tests are unaffected.
	 */
	jobStepStore?: JobStepStore;
}

/**
 * Validate an inbound {@link JobRequest}. `jobId` must be present; `userId` is a
 * string or null; `plan` is validated against the shared Zod contract (so a
 * malformed plan rejects here rather than deep inside dispatch).
 */
function parseJobRequest(request: JobRequest): JobRequest {
	// The Inngest approval-event `if` expression interpolates
	// `jobId` (`inngest.ts`), so the worker re-validates the shape itself instead of
	// relying on the web route's `z.uuid()`.
	if (typeof request?.jobId !== "string" || !jobIdSchema.safeParse(request.jobId).success) {
		throw new Error("JobRequest.jobId must be a UUID");
	}
	if (request.userId !== null && typeof request.userId !== "string") {
		throw new Error("JobRequest.userId must be a string or null");
	}
	const plan = supervisorPlanSchema.parse(request.plan);
	return { jobId: request.jobId, userId: request.userId, plan };
}

/**
 * Wrap the caller's {@link JobEventSink} so that, as the supervisor emits the
 * progress union, one child span is opened per specialist step carrying the
 * agent name. `step-start` (which alone carries the specialist `kind`)
 * opens the span; the matching `completion` / `error` closes it. Every event is
 * forwarded to `userEmit` unchanged — instrumentation is additive.
 *
 * D3 /: on a step-level `completion` event whose `result` carries a `usage`
 * field (document-generation specialists only in the current schema), the
 * observed `totalTokens` is recorded via `jobStepStore.recordStepUsage` as an
 * absolute value (server-observed). The read is structural — no Zod parse —
 * because the event was already validated upstream by the supervisor.
 */
function instrumentEmit(
	tracer: WorkerTracer,
	jobId: string,
	userId: string,
	userEmit: JobEventSink | undefined,
	jobStepStore?: JobStepStore,
): JobEventSink {
	const stepSpans = new Map<string, WorkerSpan>();
	return async (event) => {
		switch (event.type) {
			case "step-start": {
				const span = tracer.startSpan("worker.step", {
					jobId,
					userId,
					stepId: event.stepId,
					agent: event.kind,
				});
				stepSpans.set(event.stepId, span);
				break;
			}
			case "completion": {
				if (event.stepId) {
					// Record observed usage before closing the span so
					// the cumulative count is up to date by the time the route reads it.
					const totalTokens = (event.result as { usage?: { totalTokens?: unknown } } | undefined)
						?.usage?.totalTokens;
					if (typeof totalTokens === "number" && jobStepStore) {
						await jobStepStore.recordStepUsage(jobId, event.stepId, totalTokens);
					}
					stepSpans.get(event.stepId)?.end();
					stepSpans.delete(event.stepId);
				}
				break;
			}
			case "error": {
				if (event.stepId) {
					const span = stepSpans.get(event.stepId);
					span?.setError(event.message);
					span?.end();
					stepSpans.delete(event.stepId);
				}
				break;
			}
			default:
				break;
		}
		await userEmit?.(event);
	};
}

/**
 * Execute one durable job.
 *
 * Opens a job-level span carrying `jobId` + `userId`, routes the
 * supervisor plan through the injected durable-step port (`options.step`;
 * default in-process), attaches an agent-named span per step, and streams the
 * {@link JobEvent} union to `options.emit`. On any step failure the job span is
 * marked errored and the error is rethrown — the durable engine owns
 * retry/resume, so `runJob` never swallows it.
 */
export async function runJob(
	deps: AgentDeps,
	request: JobRequest,
	options: RunJobOptions = {},
): Promise<WorkflowStepResult[]> {
	const { jobId, userId, plan } = parseJobRequest(request);
	const {
		tracer = noopTracer,
		emit: userEmit,
		step: engineStep,
		requiresApproval,
		requiresApprovalForKind,
		approvalGate,
		approvalTimeout,
		jobStore,
		jobStepStore,
		...supervisorRest
	} = options;
	const userLabel = userId ?? "anonymous";

	// Resolve `requiresApprovalForKind` against this request's own plan (only
	// available now, not at registration time — see the option's doc comment)
	// and combine with `requiresApproval`: either flagging a step suspends it.
	const stepKindById = new Map(plan.steps.map((s) => [s.stepId, s.task.kind]));
	const effectiveRequiresApproval =
		requiresApproval || requiresApprovalForKind
			? (stepId: string) => {
					const kind = stepKindById.get(stepId);
					return (
						(requiresApproval?.(stepId) ?? false) ||
						(kind !== undefined && (requiresApprovalForKind?.(kind) ?? false))
					);
				}
			: undefined;

	// Persist ownership before dispatch so an authz check can
	// look it up later. This runs on every replay of the Inngest function body
	// (retries, and resume after an approval `waitForEvent`), so the insert is
	// idempotent (`onConflictDoNothing`) — a replayed insert is a safe no-op,
	// while a genuine failure still blocks dispatch (fail-loud).
	await jobStore?.insert({ id: jobId, userId, workflow: "supervisor-plan" });

	const jobSpan = tracer.startSpan("worker.job", { jobId, userId: userLabel });
	// D3: pass jobStepStore so instrumentEmit can record step-level usage.
	const emit = instrumentEmit(tracer, jobId, userLabel, userEmit, jobStepStore);

	// When any step needs HITL approval, wrap the durable-step port so it
	// suspends for approval before the checkpointed step; otherwise
	// pass the engine step straight through (undefined → supervisor's in-process
	// default). Both preserve checkpoint replay across a restart.
	const step = effectiveRequiresApproval
		? createDurableStepRunner(engineStep ?? DIRECT_STEP_RUNNER, {
				jobId,
				requiresApproval: effectiveRequiresApproval,
				approvalGate,
				approvalTimeout,
				jobStepStore,
				jobStore,
				now: deps.now,
			})
		: engineStep;
	const workflow = createSupervisorWorkflow(deps, {
		// Bound the whole plan by JOB_TOKEN_BUDGET, not only the
		// approval-resume path. A caller-supplied `tokenBudget` wins (test seam).
		tokenBudget: parseAiEnv().JOB_TOKEN_BUDGET,
		...supervisorRest,
		emit,
		...(step ? { step } : {}),
	});

	try {
		const results = await workflow.dispatch(plan, { jobId });
		await jobStore?.setStatus(jobId, "completed");
		jobSpan.end();
		return results;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		jobSpan.recordException(error);
		jobSpan.setError(message);
		jobSpan.end();
		throw error;
	}
}

/* -------------------------------------------------------------------------- */
/* Engine binding — worker entry + web↔worker split                           */
/* -------------------------------------------------------------------------- */

/**
 * Build the durable job-function handler. The engine invokes it per
 * `job/requested` event, supplying its durable `step`; the handler routes that
 * step into {@link runJob} so completed steps are checkpointed/memoized by the
 * engine without this module importing it.
 */
export function createJobHandler(
	deps: AgentDeps,
	options: RunJobOptions = {},
): (ctx: JobFunctionContext) => Promise<WorkflowStepResult[]> {
	return ({ event, step, waitForApproval }) =>
		runJob(deps, event.data, {
			...options,
			step,
			// The engine's durable `waitForApproval` (Inngest `step.waitForEvent`)
			// is the approval gate unless a caller override was supplied.
			approvalGate: options.approvalGate ?? waitForApproval,
		});
}

/**
 * Close a job the engine has given up on (every retry used). Marks it `failed`
 * and emits the job-level `error` event that ends the progress stream. A failed
 * attempt that will be retried does neither.
 */
export async function failJob(
	deps: AgentDeps,
	request: Pick<JobRequest, "jobId">,
	options: Pick<RunJobOptions, "jobStore" | "emit"> = {},
): Promise<void> {
	const parsed = jobIdSchema.safeParse(request?.jobId);
	if (!parsed.success) return;
	await options.jobStore?.setStatus(parsed.data, "failed");
	await options.emit?.({
		jobId: parsed.data,
		ts: deps.now().toISOString(),
		type: "error",
		message: "The job failed.",
	});
}

/**
 * Register the worker's durable job function on the engine (the worker entry,
 *). The container edge calls this with a real Inngest
 * client and then connects it (Inngest Connect / `serve`).
 */
export function registerWorker(
	engine: DurableEngine,
	deps: AgentDeps,
	options: RunJobOptions = {},
): unknown {
	return engine.createFunction(
		JOB_FUNCTION_CONFIG,
		{ event: JOB_REQUESTED_EVENT },
		createJobHandler(deps, options),
	);
}

/**
 * Submit a job from `apps/web` (web↔worker decoupling): fire a
 * `job/requested` event and return. The engine durably enqueues it and invokes
 * the worker's function — submission never blocks on execution. `POST /api/jobs`
 * calls this after validating the request.
 *
 * Idempotent on `request.jobId` (Inngest `EventPayload.id`): a retried or
 * duplicated submission for the same job collapses to one durable run instead
 * of dispatching the plan twice.
 */
export function submitJob(engine: DurableEngine, request: JobRequest): Promise<unknown> | unknown {
	return engine.send({ name: JOB_REQUESTED_EVENT, data: request, id: request.jobId });
}

/**
 * Submit an approval decision from the web approval UI, resuming a
 * workflow suspended awaiting approval. Fires an {@link APPROVAL_EVENT}
 * the engine matches (by `jobId`) to the suspended `waitForApproval`, which then
 * resumes from its checkpoint — reject/edit-args carried on the signal.
 *
 * Idempotent on `"<jobId>:<stepId>"` (D5): a retried or duplicated
 * submission for the same step collapses to one resume rather than triggering
 * multiple resumes for the same suspended wait — symmetric with {@link submitJob}.
 */
export function submitApproval(
	engine: DurableEngine,
	signal: ApprovalSignal,
): Promise<unknown> | unknown {
	return engine.send({
		name: APPROVAL_EVENT,
		data: signal,
		id: `${signal.jobId}:${signal.stepId}`,
	});
}
