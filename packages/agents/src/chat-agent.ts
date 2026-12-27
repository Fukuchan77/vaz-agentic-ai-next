import { trace } from "@opentelemetry/api";
import { resolveModel } from "@vaz/config/provider";
import { createRetrievalCapability, type RagDatabase } from "@vaz/rag/tools";
import type { AgentDeps, RunAuditEntry } from "@vaz/schemas/deps";
import { parseAiEnv } from "@vaz/schemas/env";
import type { RetrievedChunk } from "@vaz/schemas/rag";
import { CHAT_TIMEOUT_MS, MAX_CHAT_OUTPUT_TOKENS } from "@vaz/schemas/request-limits";
import { createEmailCapability, createTimeCapability } from "@vaz/tools/index";
import {
	convertToModelMessages,
	type GenerateTextEndEvent,
	isStepCount,
	type LanguageModel,
	type ModelMessage,
	type PrepareStepFunction,
	type StopCondition,
	streamText,
	type ToolSet,
	type UIMessage,
} from "ai";
import { createToolApprovalPolicy } from "./approval-policy";
import { createAuditHook } from "./audit-hook";
import { CHAT_SYSTEM_PROMPT, toRetrievedContextMessage } from "./prompt";
import { deriveStopReason } from "./stop-reason";

/**
 * Max agent steps: let the model keep generating after a tool call. Kept at the
 * value the chat route used before this containment (`isStepCount(5)`) so the
 * migration is behavior-equivalent.
 */
const MAX_STEPS = 5;

/** Input to a single chat turn. `messages` are UI messages from the client. */
export interface ChatAgentStreamOptions {
	messages: UIMessage[];
	/** The caller's signal (the HTTP request's): aborting it stops generation. */
	abortSignal?: AbortSignal;
}

/** The RAG retrieval tool bundle (`{ searchDocuments }`) from `@vaz/rag`. */
export type RetrievalCapability = ReturnType<typeof createRetrievalCapability>;

/**
 * True when `db` is a usable Drizzle client (exposes `select`). Duck-typed so a
 * non-null but non-Drizzle `db` does not silently opt into RAG registration and
 * fail only at tool-execution time.
 */
function isRagDatabase(db: unknown): db is RagDatabase {
	return typeof (db as { select?: unknown } | null | undefined)?.select === "function";
}

/**
 * Construction-time overrides for {@link createChatAgent}.
 *
 * `model` is a test seam: unit tests drive the agent with
 * `MockLanguageModelV4` (`ai/test`) so tool selection / loop control are
 * verifiable with no network / no LLM call. Production callers omit it
 * and the model is resolved from env per turn (see below).
 *
 * `retrieval` is the RAG capability. It is a test seam / explicit
 * override; when omitted it is built from `deps` — but only when a datastore is
 * present (see {@link buildChatTools}).
 */
export interface CreateChatAgentOptions {
	model?: LanguageModel;
	retrieval?: RetrievalCapability;
	windowMessages?: WindowMessages;
}

/**
 * Optional per-step history-windowing transform: given the
 * messages `buildPrepareStep` would otherwise send unmodified, returns the
 * (possibly compacted) list to send instead. Shaped to match the AI SDK's
 * own `pruneMessages({ messages, ... })` helper so a caller can plug that
 * helper — or an equivalent compaction strategy — in directly:
 * `windowMessages: (messages) => pruneMessages({ messages, toolCalls: "before-last-3-messages" })`.
 * Omitted (the default) keeps `buildPrepareStep` byte-equivalent to before
 * this seam existed (`docs/guide/context-engineering.md`).
 */
export type WindowMessages = (messages: ModelMessage[]) => ModelMessage[];

/**
 * Assemble the agent's tool set.
 *
 * `getCurrentTime` and `sendEmail` are always registered. `sendEmail` is
 * `@vaz/tools`'s representative destructive tool — registering it here
 * is what makes the HITL approval flow (`toolApproval`,
 * {@link buildStreamTextOptions}) actually reachable from chat, not just
 * unit-testable in isolation (X-9: previously `createEmailCapability` had no
 * caller anywhere in the app). Its `needsApproval: true` declaration and the
 * `RECIPIENT_ALLOWLIST` second gate (`@vaz/tools/allowlist`) are unaffected by
 * being reachable now — both still fail closed exactly as before.
 *
 * The RAG `searchDocuments` tool is registered **only when retrieval is
 * available**: either injected via `options.retrieval`, or built from `deps`
 * when a datastore is present (`deps.db != null`). Phase 1 is stateless
 * (`db: null`) and therefore keeps the rest of the Phase 1 tool set — no RAG
 * tool, behavior otherwise unchanged.
 *
 * Exported so the registration decision is unit-testable without a stream.
 */
export function buildChatTools(
	deps: AgentDeps,
	options: Pick<CreateChatAgentOptions, "retrieval"> = {},
): ToolSet {
	const { getCurrentTime } = createTimeCapability(deps);
	const { sendEmail } = createEmailCapability(deps);

	// Register RAG only when `db` is actually a Drizzle-like client (duck-typed on
	// `select`), not merely non-null. A truthy-but-wrong `db` (raw pg Pool, flag
	// object, mock) would otherwise pass and fail only deep inside searchByVector
	// mid-stream; the guard also lets us build `AgentDeps<RagDatabase>` from the
	// narrowed `db` without an unchecked cast (: "Phase 2 consumers narrow it").
	const retrieval =
		options.retrieval ??
		(isRagDatabase(deps.db) ? createRetrievalCapability({ ...deps, db: deps.db }) : undefined);

	// A single `ToolSet` record (not a union of shapes): the RAG tool is added
	// only when retrieval is available, so with no datastore the set is
	// exactly `{ getCurrentTime, sendEmail }`.
	const tools: ToolSet = { getCurrentTime, sendEmail };
	if (retrieval) {
		tools.searchDocuments = retrieval.searchDocuments;
	}
	return tools;
}

/**
 * Injects the delimited retrieved-context block into the message
 * stream immediately after a `searchDocuments` call, so `isExternallyDrivenTurn`
 * (`./approval-policy`) can actually detect the turn as externally
 * driven — before this wiring, `toRetrievedContextMessage`
 * (`./prompt`) had no caller and the delimiter never reached the
 * message stream. Only the immediately preceding step's tool results are
 * inspected, so a chunk set is injected exactly once, right after the call
 * that produced it.
 *
 * `onExternalContext` fires whenever a block is injected. The delimiter is
 * visible to the approval policy only in the single step it is injected into;
 * an injected instruction can steer a destructive tool call several steps
 * later, so {@link buildStreamTextOptions} uses this callback to latch a
 * sticky per-run taint flag that keeps forcing approval for the rest of the
 * run.
 *
 * `windowMessages` is an optional history-windowing seam: when
 * given, it runs over the step's message list — after any retrieved-context
 * append — every step, not only steps that inject context, since compaction
 * needs to act on the whole growing history. When omitted, behavior is
 * byte-equivalent to before this seam existed: `{}` with no context to
 * inject, or `{ messages: [...messages, contextMessage] }` with one.
 */
function buildPrepareStep(
	onExternalContext?: () => void,
	windowMessages?: WindowMessages,
): PrepareStepFunction<ToolSet> {
	return ({ steps, messages }) => {
		const lastStep = steps.at(-1);
		const chunks = (lastStep?.toolResults ?? [])
			.filter((result) => result.toolName === "searchDocuments")
			.flatMap((result) => {
				const output = result.output as { chunks?: RetrievedChunk[] } | undefined;
				return output?.chunks ?? [];
			});
		const contextMessage = toRetrievedContextMessage(chunks);
		if (contextMessage) onExternalContext?.();

		if (!windowMessages) {
			return contextMessage ? { messages: [...messages, contextMessage] } : {};
		}
		const appended = contextMessage ? [...messages, contextMessage] : messages;
		return { messages: windowMessages(appended) };
	};
}

/**
 * Stop condition: halts the loop once the run's cumulative
 * input+output tokens reach `budget`. `StopCondition` receives only `{ steps
 * }` (no aggregated usage), so the per-step `usage` is reduced here — the
 * same self-sum the official loop-control budget example uses, since v7's
 * `totalTokens` can include reasoning tokens that don't match input+output.
 */
function buildBudgetStopCondition(budget: number): StopCondition<ToolSet> {
	return ({ steps }) =>
		steps.reduce(
			(total, step) => total + (step.usage.inputTokens ?? 0) + (step.usage.outputTokens ?? 0),
			0,
		) >= budget;
}

/**
 * `onEnd` derives the closed `stop_reason` vocabulary
 * out-of-hook via {@link deriveStopReason} and records it two places —
 * OTel span attributes (`vaz.stop_reason`/`vaz.raw_finish_reason`) and
 * `deps.audit.recordRun` (no raw prompts/tool args).
 *
 * Both sinks are fail-soft: a missing/broken tracer must never break a chat
 * run (mirrors `@vaz/config#initTelemetry`'s try/catch), and a sink
 * that doesn't implement `recordRun` is a no-op (backward
 * compatibility) rather than an error.
 */
function buildOnEnd(deps: AgentDeps, options: { budget: number; maxSteps: number }) {
	return async (event: GenerateTextEndEvent<ToolSet>) => {
		const stopReason = deriveStopReason({
			finishReason: event.finishReason,
			totalUsage: event.totalUsage,
			steps: event.steps,
			budget: options.budget,
			maxSteps: options.maxSteps,
		});

		try {
			trace.getActiveSpan()?.setAttributes({
				"vaz.stop_reason": stopReason,
				"vaz.raw_finish_reason": event.finishReason,
			});
		} catch {
			// Fail-soft: telemetry attribution must never break the run.
		}

		if (!deps.audit?.recordRun) return;
		const entry: RunAuditEntry = {
			stopReason,
			inputTokens: event.totalUsage.inputTokens ?? 0,
			outputTokens: event.totalUsage.outputTokens ?? 0,
			totalTokens: event.totalUsage.totalTokens ?? 0,
			stepCount: event.steps.length,
			userId: deps.runtimeContext?.userId ?? null,
			jobId: null,
			ts: deps.now(),
		};
		try {
			await deps.audit.recordRun(entry);
		} catch (error) {
			deps.logger.error("onEnd: failed to record run metrics", {
				stopReason,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	};
}

/**
 * `onAbort` fires instead of `onEnd` when the caller aborts or the run times
 * out. Such a run has no `stop_reason` (the vocabulary is unchanged, ADR-0004), so
 * it is only marked on the span and logged: ids and counts, never content.
 * Fail-soft like `onEnd`.
 */
function buildOnAbort(deps: AgentDeps) {
	return ({ steps }: { steps: readonly unknown[] }) => {
		try {
			trace.getActiveSpan()?.setAttributes({ "vaz.aborted": true });
		} catch {
			// Fail-soft: telemetry attribution must never break the run.
		}
		deps.logger.info("chat run aborted", {
			agentName: "chat-agent",
			completedSteps: steps.length,
		});
	};
}

/**
 * Build the exact options object passed to `streamText`. Exported
 * so every wired defense is unit-testable directly — calling `toolApproval`/
 * `onToolExecutionStart`/`prepareStep` with synthetic input — without needing
 * a live model turn (mirrors {@link buildChatTools}'s "exported so the
 * registration decision is unit-testable without a stream" precedent).
 *
 * Wires: `runtimeContext` (lifts `deps.runtimeContext.userId` onto every
 * span `@vaz/config`'s `initTelemetry` enriches); `onToolExecutionStart` (
 * the audit-firing hook, `./audit-hook`); `toolApproval` (the HITL
 * decision policy, `./approval-policy`); `prepareStep` (see
 * {@link buildPrepareStep}), including the optional `options.windowMessages`
 * history-windowing seam.
 *
 * sticky taint: `prepareStep` injects the retrieved-context delimiter for
 * only the step right after retrieval, but a prompt-injected instruction can
 * defer a destructive tool call to a later step. A per-run `externallyDriven`
 * flag (latched the first time any context block is injected) is fed to the
 * approval policy so the turn stays "externally driven" — and destructive-
 * capable tools stay gated behind human approval — for the rest of the run,
 * even after the delimiter scrolls out of the step's message window. The flag
 * is scoped to this call (one per `stream()`), so taint never leaks across
 * requests.
 *
 * `experimental_toolApprovalSecret` (X-9): this chat path is stateless — the
 * server holds no session, so a client resubmits the full message history
 * (including any prior `tool-approval-request`) on every turn. Without a
 * secret, the AI SDK re-synthesizes a `tool-approval-request` straight from
 * whatever `approval.id` the client sends, so a forged id trivially matches
 * itself (see the `ai` package's tool-approvals docs, "Trust model") and the
 * `needsApproval`/`toolApproval` gate above becomes a rubber stamp — the
 * `RECIPIENT_ALLOWLIST` second gate (`@vaz/tools/allowlist`) would be the
 * *only* real control left. Signing with `TOOL_APPROVAL_SECRET` makes the
 * SDK HMAC-bind each approval request to the exact tool/call/input at
 * issuance and reject a forged or tampered one (`AI_InvalidToolApprovalSignatureError`)
 * before the tool ever executes. `undefined` (unset) keeps the SDK's
 * documented backward-compatible behavior — chat still works, just without
 * this binding; see `.env.example` for why it should be set in any real
 * deployment. Because that degradation is invisible from the client's point of
 * view, an unset secret is logged once per run at `warn` (the value itself is
 * never logged — it is a secret, and forbids it regardless). With
 * `NODE_ENV=production` an unset secret is fatal instead.
 *
 * The value is read through `parseAiEnv()` rather than `process.env` directly,
 * so every env read under `packages/*` goes through the one validated schema
 * (`@vaz/schemas/env`). That is also what normalises the empty-string case
 * (`TOOL_APPROVAL_SECRET=`, as `.env.example` ships it) to `undefined` rather
 * than silently signing with an empty key.
 */
export function buildStreamTextOptions(
	deps: AgentDeps,
	options: CreateChatAgentOptions,
	tools: ToolSet,
	messages: ModelMessage[],
) {
	let externallyDriven = false;
	const aiEnv = parseAiEnv();
	const budget = aiEnv.CHAT_TOKEN_BUDGET;
	const toolApprovalSecret = aiEnv.TOOL_APPROVAL_SECRET;
	if (toolApprovalSecret === undefined && aiEnv.NODE_ENV === "production") {
		// In production an unset secret turns the HITL gate
		// into a rubber stamp, so refuse to run rather than warn. The route turns this
		// into a 500 (and logs the message, which names no secret value).
		throw new Error(
			"TOOL_APPROVAL_SECRET must be set when NODE_ENV=production " +
				"(tool approvals would not be HMAC-bound)",
		);
	}
	if (toolApprovalSecret === undefined) {
		deps.logger.warn(
			"TOOL_APPROVAL_SECRET is unset — tool approvals are not HMAC-bound; a forged " +
				"approval id passes the HITL gate and RECIPIENT_ALLOWLIST is the only control left",
			{ agentName: "chat-agent" },
		);
	}
	return {
		model: options.model ?? resolveModel(),
		system: CHAT_SYSTEM_PROMPT,
		messages,
		tools,
		// Array = OR semantics: stop at the step cap OR the cumulative
		// token budget, whichever comes first.
		stopWhen: [isStepCount(MAX_STEPS), buildBudgetStopCondition(budget)],
		// Per-request cost bounds: output tokens per step, wall clock per run.
		maxOutputTokens: MAX_CHAT_OUTPUT_TOKENS,
		timeout: { totalMs: CHAT_TIMEOUT_MS },
		runtimeContext: { userId: deps.runtimeContext?.userId ?? null, agentName: "chat-agent" },
		toolApproval: createToolApprovalPolicy({
			// Additive sticky signal; the policy still OR-s in its own delimiter scan.
			isExternallyDriven: () => externallyDriven,
		}),
		experimental_toolApprovalSecret: toolApprovalSecret,
		prepareStep: buildPrepareStep(() => {
			externallyDriven = true;
		}, options.windowMessages),
		onEnd: buildOnEnd(deps, { budget, maxSteps: MAX_STEPS }),
		onAbort: buildOnAbort(deps),
		...createAuditHook(deps),
	};
}

/**
 * `createChatAgent(deps)` — the chat agent core.
 *
 * Orchestration lives here, not in the route; the route is a thin HTTP⇔Agent
 * adapter that validates input and bridges the returned stream
 * through `toUIMessageStream` → `createUIMessageStreamResponse`.
 *
 * Tools (see {@link buildChatTools}): the Phase 1 `getCurrentTime` tool always,
 * plus the RAG `searchDocuments` tool when a datastore is available. The
 * retrieval tool returns typed `RetrievedChunk` / `Citation` values as its tool
 * result; `buildStreamTextOptions`'s `prepareStep` additionally
 * injects an explicitly delimited context block right after that call,
 * on top of the tool-role result the SDK appends automatically (never merged
 * into the system prompt). With no datastore (`db: null`) the tool set is
 * exactly Phase 1's, so the chat path is behavior-equivalent to before RAG
 *
 *
 * Runtime concerns arrive via `deps`: the time capability reads
 * `deps.now()` from closure; the retrieval capability reads `deps.db` /
 * `deps.logger`. The model is resolved lazily inside `stream()` via
 * `@vaz/config`'s `resolveModel()` (no model IDs hardcoded here),
 * so provider switching stays per-request. A unit test may inject
 * `options.model` (bypass env / network) and `options.retrieval`.
 *
 * `deps.runtimeContext` carries the authenticated caller's
 * `{ userId, role }`, populated per-request by `apps/web/src/app/api/chat/route.ts`
 * from `auth()`/`toRuntimeContext()`. `buildStreamTextOptions`
 * lifts `userId` onto `streamText`'s `runtimeContext` — no tool-set
 * change results, so this remains behavior-equivalent for the response itself
 * Only span attribution and the HITL/audit wiring below are new.
 */
export function createChatAgent(deps: AgentDeps, options: CreateChatAgentOptions = {}) {
	const tools = buildChatTools(deps, options);

	return {
		async stream({ messages, abortSignal }: ChatAgentStreamOptions) {
			const modelMessages = await convertToModelMessages(messages);
			return streamText({
				...buildStreamTextOptions(deps, options, tools, modelMessages),
				abortSignal,
			});
		},
	};
}

/** Public agent handle returned by {@link createChatAgent} (`stream(...)`). */
export type ChatAgent = ReturnType<typeof createChatAgent>;
