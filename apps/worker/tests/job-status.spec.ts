import type { AgentDeps } from "@vaz/schemas/deps";
import type { JobEvent } from "@vaz/schemas/workflows";
import { failJob, type RunJobOptions, runJob } from "../src/main";

/** `job.status` across a run, an approval wait and a final failure. */

const jobId = "11111111-1111-4111-8111-111111111111";
const stepId = "22222222-2222-4222-8222-222222222222";
const request = {
	jobId,
	userId: null,
	plan: {
		goal: "goal",
		steps: [{ stepId, task: { kind: "data-processing" as const, operation: "op", input: 1 } }],
	},
};

const deps: AgentDeps = {
	db: null,
	logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
	now: () => new Date("2026-01-01T00:00:00.000Z"),
};

function harness(options: RunJobOptions = {}) {
	const log: string[] = [];
	const run = runJob(deps, request, {
		specialists: { "data-processing": async () => ({ kind: "data-processing", result: "ok" }) },
		jobStore: {
			insert: async () => {},
			findOwnerUserId: async () => ({ found: true, userId: null }),
			setStatus: async (_id, status) => {
				log.push(status);
			},
		},
		...options,
	});
	return { log, run };
}

test("a finished job is completed", async () => {
	const { log, run } = harness();
	await run;
	expect(log).toEqual(["completed"]);
});

test("a step waiting for approval is suspended before it is registered, then running again", async () => {
	const order: string[] = [];
	const { run } = harness({
		requiresApproval: () => true,
		jobStore: {
			insert: async () => {},
			findOwnerUserId: async () => ({ found: true, userId: null }),
			setStatus: async (_id, status) => {
				order.push(status);
			},
		},
		jobStepStore: {
			registerPending: async () => {
				order.push("registerPending");
			},
			recordStepUsage: async () => {},
			claimPending: async () => ({ rowCount: 0, totalTokens: 0 }),
		},
		approvalGate: async () => {
			order.push("gate");
			return { approved: true };
		},
	});
	await run;
	expect(order).toEqual(["suspended", "registerPending", "gate", "running", "completed"]);
});

test("a failed attempt does not mark the job failed, because it is retried", async () => {
	const { log, run } = harness({
		specialists: {
			"data-processing": async () => {
				throw new Error("boom");
			},
		},
	});
	await expect(run).rejects.toThrow("boom");
	expect(log).toEqual([]);
});

test("failJob marks the job failed and ends the progress stream", async () => {
	const setStatus = vi.fn(async () => {});
	const events: JobEvent[] = [];

	await failJob(
		deps,
		{ jobId },
		{
			jobStore: { insert: vi.fn(), findOwnerUserId: vi.fn(), setStatus },
			emit: (event) => {
				events.push(event);
			},
		},
	);

	expect(setStatus).toHaveBeenCalledWith(jobId, "failed");
	expect(events).toEqual([
		{ jobId, ts: "2026-01-01T00:00:00.000Z", type: "error", message: "The job failed." },
	]);
});

test("failJob ignores a job id that is not a UUID", async () => {
	const setStatus = vi.fn(async () => {});
	await failJob(
		deps,
		{ jobId: "nope" },
		{ jobStore: { insert: vi.fn(), findOwnerUserId: vi.fn(), setStatus } },
	);
	expect(setStatus).not.toHaveBeenCalled();
});

test("an expired approval wait consumes its pending step, so no form is left behind", async () => {
	const claimed: string[][] = [];
	const { run } = harness({
		requiresApproval: () => true,
		jobStepStore: {
			registerPending: async () => {},
			recordStepUsage: async () => {},
			claimPending: async (_jobId, stepIds) => {
				claimed.push([...stepIds]);
				return { rowCount: stepIds.length, totalTokens: 0 };
			},
		},
		approvalGate: async () => null,
	});
	await expect(run).rejects.toThrow("expired");
	expect(claimed).toEqual([[stepId]]);
});
