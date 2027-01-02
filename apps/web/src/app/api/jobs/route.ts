import { randomUUID } from "node:crypto";
import { MAX_JOB_BODY_BYTES } from "@vaz/schemas/request-limits";
import { supervisorPlanSchema } from "@vaz/schemas/workflows";
import { createInngestEngine } from "@vaz/worker/src/inngest";
import { type DurableEngine, type JobRequest, submitJob } from "@vaz/worker/src/main";
import { z } from "zod";
import { guardCostRoute } from "@/lib/access-guard";
import { deriveJobId } from "@/lib/job-id";
import { listJobs, resolveJobCaller } from "@/lib/jobs";

/**
 * `POST /api/jobs` — submit a supervisor workflow for durable execution.
 *
 * The route validates the body against the shared `SupervisorPlan` contract
 * (`@vaz/schemas/workflows`), generates the job's correlation id, and hands it
 * to the durable engine via `submitJob` — submission returns as soon as the
 * engine has durably enqueued the event, decoupled from execution in
 * `apps/worker`. The returned `jobId` is what `GET /api/jobs/:id/stream`
 * and `POST /api/jobs/:id/approve` correlate against.
 *
 * `JobRequest.userId` is the Auth.js session's user id.
 *
 * ACCESS (ADR-0013): `guardCostRoute` runs first — session required
 * (`401`, unless `AUTH_REQUIRED=false`), per-user + per-IP rate limit (`429`),
 * byte-capped body (`413`). One anonymous request used to queue up to
 * `MAX_PLAN_STEPS` LLM calls (× Inngest retries) with no limit. `userId` is
 * `null` only when `AUTH_REQUIRED=false`.
 *
 * IDEMPOTENCY: an optional `Idempotency-Key` header (UUID) makes a retried
 * submission safe. The `jobId` is derived from the caller, the key and the plan
 * (`@/lib/job-id`), and Inngest dedupes events on it. The key is never used as
 * the `jobId` itself: that let one caller's key collide with another caller's
 * job, and dropped a different plan sent under a reused key while answering `202`.
 */
export async function POST(req: Request) {
	const guarded = await guardCostRoute(req, { scope: "jobs", maxBodyBytes: MAX_JOB_BODY_BYTES });
	if (!guarded.ok) return guarded.response;

	const parsed = supervisorPlanSchema.safeParse(guarded.body);
	if (!parsed.success) {
		return Response.json(
			{ error: "Invalid job request", issues: parsed.error.issues },
			{ status: 400 },
		);
	}

	const idempotencyKey = req.headers.get("Idempotency-Key");
	if (idempotencyKey !== null && !z.uuid().safeParse(idempotencyKey).success) {
		return Response.json(
			{ error: "Invalid Idempotency-Key header (must be a UUID)" },
			{ status: 400 },
		);
	}

	const request: JobRequest = {
		jobId:
			idempotencyKey === null
				? randomUUID()
				: deriveJobId(guarded.userId, idempotencyKey, parsed.data),
		userId: guarded.userId,
		plan: parsed.data,
	};

	try {
		// Inngest's real client type doesn't structurally narrow to the
		// engine-agnostic `DurableEngine` port (overloaded `createFunction`); cast
		// at this single edge, mirroring `apps/worker/src/inngest.ts`'s adapters.
		const engine = (await createInngestEngine()) as unknown as DurableEngine;
		await submitJob(engine, request);
	} catch (error) {
		console.error("Failed to submit job", error);
		return Response.json({ error: "Failed to submit job" }, { status: 500 });
	}

	// 202: the job is durably enqueued, not yet executed — mirrors the
	// web↔worker decoupling (execution progress arrives over the SSE stream).
	return Response.json({ jobId: request.jobId }, { status: 202 });
}

/** `GET /api/jobs` — the caller's jobs, newest first. */
export async function GET() {
	const caller = await resolveJobCaller();
	if (!caller.ok) return caller.response;
	try {
		return Response.json({ jobs: await listJobs(caller.callerId) });
	} catch (error) {
		console.error("Failed to list jobs", error);
		return Response.json({ error: "Service unavailable" }, { status: 500 });
	}
}
