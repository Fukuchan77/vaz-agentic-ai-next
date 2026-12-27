import { z } from "zod";
import type { JobEvent } from "./workflows";

/**
 * Read-side contracts for durable jobs (`GET /api/jobs`, `GET /api/jobs/:id`)
 * and the identity of a progress event.
 */

/** Job lifecycle states; kept equal to `job_status` in `@vaz/db`. */
export const jobStatusSchema = z.enum(["pending", "running", "suspended", "completed", "failed"]);

export type JobStatus = z.infer<typeof jobStatusSchema>;

export const jobSummarySchema = z.object({
	id: z.uuid(),
	status: jobStatusSchema,
	createdAt: z.iso.datetime(),
});

export type JobSummary = z.infer<typeof jobSummarySchema>;

export const jobListSchema = z.object({ jobs: z.array(jobSummarySchema) });

export const jobDetailSchema = jobSummarySchema.extend({
	pendingStepIds: z.array(z.uuid()),
});

export type JobDetail = z.infer<typeof jobDetailSchema>;

/**
 * Identity of a progress event. The durable engine re-runs the job function body
 * on every step, so events published outside a step are stored and sent again
 * with a later `ts`; readers keep the first one per key.
 */
export function jobEventKey(event: JobEvent): string {
	switch (event.type) {
		case "token":
			// Deltas repeat legitimately.
			return `token:${event.stepId}:${event.ts}:${event.delta}`;
		case "tool-call":
			return `tool-call:${event.stepId}:${event.toolCallId}`;
		case "step-start":
			return `step-start:${event.stepId}`;
		default:
			return `${event.type}:${event.stepId ?? ""}`;
	}
}
