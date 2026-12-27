import { jobEventKey } from "@vaz/schemas/jobs";
import type { JobEvent } from "@vaz/schemas/workflows";

const jobId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const stepId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const first: JobEvent = {
	jobId,
	ts: "2026-01-01T00:00:00.000Z",
	type: "step-start",
	stepId,
	kind: "rag-research",
};

test("a replayed event has the same key even with a later timestamp", () => {
	expect(jobEventKey({ ...first, ts: "2026-01-01T00:00:09.000Z" })).toBe(jobEventKey(first));
});

test("a step completion and the job completion have different keys", () => {
	const ts = first.ts;
	expect(jobEventKey({ jobId, ts, type: "completion", stepId })).not.toBe(
		jobEventKey({ jobId, ts, type: "completion" }),
	);
});
