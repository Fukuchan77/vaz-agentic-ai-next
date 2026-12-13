import { z } from "zod";

/**
 * Closed run-termination vocabulary.
 *
 * AI SDK v7's `finishReason` does not surface a distinct value when a run
 * stops because of the cumulative token-budget predicate (it just reports the
 * final step's model-native reason, e.g. `"stop"`) — so `stop_reason` cannot
 * be read off `finishReason` directly. `@vaz/agents#deriveStopReason` derives
 * this closed enum out-of-hook from `{ finishReason, totalUsage, steps,
 * budget, maxSteps }`, in priority order `error` → `budget-exceeded` →
 * `step-cap` → `natural` (native `"length"`/`"content-filter"`/`"other"` fold
 * into `natural`; the raw `finishReason` is recorded separately as a
 * telemetry attribute for anyone who needs the unfolded detail).
 */
export const runStopReasonSchema = z.enum(["natural", "step-cap", "budget-exceeded", "error"]);

export type RunStopReason = z.infer<typeof runStopReasonSchema>;

/**
 * Token-usage fields shared by {@link runMetricsSchema} and a single
 * `document-generation` specialist result's `usage`: the
 * supervisor sums one of these per document-generation step to build the
 * job-level `runMetricsSchema` it attaches to the final `JobEvent`
 * completion. Fields mirror the v7 `usage` shape (`inputTokens`/
 * `outputTokens`/`totalTokens` — the v6 `promptTokens`/`completionTokens`
 * names were retired).
 */
export const runUsageSchema = z.object({
	inputTokens: z.number().int().nonnegative(),
	outputTokens: z.number().int().nonnegative(),
	totalTokens: z.number().int().nonnegative(),
});

export type RunUsage = z.infer<typeof runUsageSchema>;

/**
 * Aggregate metrics for one completed chat/supervisor run. Token fields ({@link runUsageSchema}) are the run's cumulative
 * total, not a single step's. This shape is consumed both by
 * `deps.audit.recordRun` (no raw prompts/tool args) and by
 * `JobEvent`'s `completion.metrics` (optional field kept SSE
 * wire-backward-compatible).
 */
export const runMetricsSchema = runUsageSchema.extend({
	stopReason: runStopReasonSchema,
	stepCount: z.number().int().positive(),
});

export type RunMetrics = z.infer<typeof runMetricsSchema>;
