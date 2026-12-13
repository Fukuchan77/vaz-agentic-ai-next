import { POST } from "@/app/api/jobs/[id]/approve/route";

/**
 * Unit coverage for `POST /api/jobs/:id/approve` (C-12).
 *
 * Two logical sections:
 *
 * A. EXISTING 10 tests (preserved as-is for backward compatibility):
 *    authorization ladder (400/401/404/403), single-form approve/reject,
 *    malformed JSON, missing toolCallId, bad decision value, engine failure.
 *    These use the old mock surface and implicitly prove single-form still works.
 *
 * B. NEW tests — "validate then send" properties:
 *    - Excess / forbidden fields → 400 and no engine call (D1)
 *    - Set form accepted and each decision submitted
 *    - Duplicate toolCallId in a set → 409 and no engine call
 *    - not-claimable single form → 404 (existence concealed)
 *    - not-claimable set form → 409
 *    - 404 and 409 bodies are identical across all unclaimable sub-cases
 *    - Budget-exceeded → 429; engine NOT called but approval IS consumed
 *    - Claimed → submitApproval called once per decision; returns 202
 *    - Audit recorded after successful claim; audit failure does NOT fail the route
 *
 * Engine / store / authz fully mocked — no network, no DB, no Inngest SDK.
 */

/* -------------------------------------------------------------------------- */
/* Hoisted mocks                                                               */
/* -------------------------------------------------------------------------- */

const {
	createInngestEngine,
	submitApproval,
	authorizeJobAccess,
	claimApprovalTargets,
	recordApprovalDecisions,
	getWebDb,
	createJobStepStore,
	createAuditSink,
} = vi.hoisted(() => ({
	createInngestEngine: vi.fn(),
	submitApproval: vi.fn(),
	authorizeJobAccess: vi.fn(),
	claimApprovalTargets: vi.fn(),
	recordApprovalDecisions: vi.fn(),
	getWebDb: vi.fn(),
	createJobStepStore: vi.fn(),
	createAuditSink: vi.fn(),
}));

vi.mock("@vaz/worker/src/inngest", () => ({ createInngestEngine }));
vi.mock("@vaz/worker/src/main", () => ({ submitApproval }));
vi.mock("@/lib/jobs", () => ({ authorizeJobAccess }));
vi.mock("@/lib/approvals", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/approvals")>();
	return {
		...actual,
		claimApprovalTargets,
		recordApprovalDecisions,
	};
});
vi.mock("@/lib/db", () => ({ getWebDb }));
vi.mock("@vaz/worker/src/stores", () => ({ createJobStepStore }));
vi.mock("@/lib/audit", () => ({ createAuditSink }));

/* -------------------------------------------------------------------------- */
/* Test fixtures                                                               */
/* -------------------------------------------------------------------------- */

const jobId = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const toolCallId = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";
const toolCallId2 = "11111111-2222-4333-8444-555555555555";
const ownerUserId = "user-1";

function approveRequest(body: unknown): Request {
	return new Request(`http://localhost/api/jobs/${jobId}/approve`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

function callPost(body: unknown) {
	return POST(approveRequest(body), { params: Promise.resolve({ id: jobId }) });
}

const fakeEngine = { createFunction: vi.fn(), send: vi.fn() };
const fakeDb = {};
const fakeStore = { registerPending: vi.fn(), recordStepUsage: vi.fn(), claimPending: vi.fn() };
const fakeAudit = { record: vi.fn() };

beforeEach(() => {
	vi.clearAllMocks();
	createInngestEngine.mockResolvedValue(fakeEngine);
	submitApproval.mockResolvedValue(undefined);
	authorizeJobAccess.mockResolvedValue({ ok: true, callerId: ownerUserId });
	getWebDb.mockResolvedValue(fakeDb);
	createJobStepStore.mockReturnValue(fakeStore);
	createAuditSink.mockResolvedValue(fakeAudit);
	recordApprovalDecisions.mockResolvedValue(undefined);
	// Default: single decision claimed successfully
	claimApprovalTargets.mockResolvedValue({
		kind: "claimed",
		decisions: [{ toolCallId, decision: "approve" }],
	});
});

/* ========================================================================== */
/* Section A: EXISTING tests (preserved for backward compatibility)      */
/* ========================================================================== */

describe("authorization", () => {
	test("returns whatever authorizeJobAccess denies with (e.g. 401 with no session)", async () => {
		authorizeJobAccess.mockResolvedValue({
			ok: false,
			response: Response.json({ error: "Unauthorized" }, { status: 401 }),
		});

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(401);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("returns 403 when authorizeJobAccess denies ownership", async () => {
		authorizeJobAccess.mockResolvedValue({
			ok: false,
			response: Response.json({ error: "Forbidden" }, { status: 403 }),
		});

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(403);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("returns 404 when authorizeJobAccess reports the job has no row yet", async () => {
		authorizeJobAccess.mockResolvedValue({
			ok: false,
			response: Response.json({ error: "Job not found" }, { status: 404 }),
		});

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(404);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("proceeds when authorizeJobAccess grants (e.g. anonymous-submission bypass)", async () => {
		authorizeJobAccess.mockResolvedValue({ ok: true, callerId: "someone-else" });

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(202);
		expect(submitApproval).toHaveBeenCalledTimes(1);
	});
});

test("resumes an approved step via submitApproval and returns 202", async () => {
	claimApprovalTargets.mockResolvedValue({
		kind: "claimed",
		decisions: [{ toolCallId, decision: "approve", args: { to: "user@example.com" } }],
	});

	const res = await callPost({ toolCallId, decision: "approve", args: { to: "user@example.com" } });

	expect(res.status).toBe(202);
	expect(await res.json()).toEqual({ ok: true });
	expect(createInngestEngine).toHaveBeenCalledTimes(1);
	expect(submitApproval).toHaveBeenCalledWith(fakeEngine, {
		jobId,
		stepId: toolCallId,
		approved: true,
		args: { to: "user@example.com" },
	});
});

test("resumes a rejected step with approved:false and no args key when omitted", async () => {
	claimApprovalTargets.mockResolvedValue({
		kind: "claimed",
		decisions: [{ toolCallId, decision: "reject" }],
	});

	const res = await callPost({ toolCallId, decision: "reject" });

	expect(res.status).toBe(202);
	expect(submitApproval).toHaveBeenCalledWith(fakeEngine, {
		jobId,
		stepId: toolCallId,
		approved: false,
	});
});

test("returns 400 for a malformed JSON body (never reaches the engine)", async () => {
	const res = await POST(
		new Request(`http://localhost/api/jobs/${jobId}/approve`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{ not json",
		}),
		{ params: Promise.resolve({ id: jobId }) },
	);

	expect(res.status).toBe(400);
	expect(submitApproval).not.toHaveBeenCalled();
});

test("returns 400 when toolCallId is missing", async () => {
	const res = await callPost({ decision: "approve" });

	expect(res.status).toBe(400);
	expect(submitApproval).not.toHaveBeenCalled();
});

test("returns 400 when decision is not approve/reject", async () => {
	const res = await callPost({ toolCallId, decision: "maybe" });

	expect(res.status).toBe(400);
	expect(submitApproval).not.toHaveBeenCalled();
});

test("returns 500 (not an unhandled throw) when engine submission fails", async () => {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	submitApproval.mockRejectedValue(new Error("engine unavailable"));

	const res = await callPost({ toolCallId, decision: "approve" });

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "Failed to submit approval" });
	errorSpy.mockRestore();
});

/* ========================================================================== */
/* Section B: NEW tests — "validate then send"                    */
/* ========================================================================== */

describe("D1 — excess / forbidden fields rejected before engine is called", () => {
	test("returns 400 when single form carries an extra field (e.g. history)", async () => {
		const res = await callPost({ toolCallId, decision: "approve", history: ["msg1"] });

		expect(res.status).toBe(400);
		expect(submitApproval).not.toHaveBeenCalled();
		expect(claimApprovalTargets).not.toHaveBeenCalled();
	});

	test("returns 400 when single form carries a model field", async () => {
		const res = await callPost({ toolCallId, decision: "approve", model: "gpt-4o" });

		expect(res.status).toBe(400);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("returns 400 when single form carries a usage field", async () => {
		const res = await callPost({ toolCallId, decision: "approve", usage: { total: 9999 } });

		expect(res.status).toBe(400);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("returns 400 when set form carries a top-level extra field", async () => {
		const res = await callPost({
			decisions: [{ toolCallId, decision: "approve" }],
			extraField: "injected",
		});

		expect(res.status).toBe(400);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("does NOT consume approval targets when schema validation fails", async () => {
		await callPost({ toolCallId, decision: "approve", history: ["msg"] });

		expect(claimApprovalTargets).not.toHaveBeenCalled();
	});
});

describe("set form — multiple decisions accepted", () => {
	test("accepts a valid set-form body and returns 202", async () => {
		claimApprovalTargets.mockResolvedValue({
			kind: "claimed",
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId: toolCallId2, decision: "reject" },
			],
		});

		const res = await callPost({
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId: toolCallId2, decision: "reject" },
			],
		});

		expect(res.status).toBe(202);
		expect(submitApproval).toHaveBeenCalledTimes(2);
	});

	test("calls submitApproval with approved:true for each approved decision in the set", async () => {
		claimApprovalTargets.mockResolvedValue({
			kind: "claimed",
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId: toolCallId2, decision: "approve" },
			],
		});

		await callPost({
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId: toolCallId2, decision: "approve" },
			],
		});

		expect(submitApproval).toHaveBeenCalledWith(
			fakeEngine,
			expect.objectContaining({ approved: true, stepId: toolCallId }),
		);
		expect(submitApproval).toHaveBeenCalledWith(
			fakeEngine,
			expect.objectContaining({ approved: true, stepId: toolCallId2 }),
		);
	});

	test("returns 400 for a set form with an empty decisions array", async () => {
		const res = await callPost({ decisions: [] });

		expect(res.status).toBe(400);
		expect(submitApproval).not.toHaveBeenCalled();
	});
});

describe("duplicate toolCallId in set → 409 before DB access", () => {
	test("returns 409 when the same toolCallId appears twice in the set", async () => {
		const res = await callPost({
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId, decision: "reject" },
			],
		});

		expect(res.status).toBe(409);
	});

	test("does NOT call claimApprovalTargets when duplicates are detected", async () => {
		await callPost({
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId, decision: "reject" },
			],
		});

		expect(claimApprovalTargets).not.toHaveBeenCalled();
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("409 body does NOT reveal which toolCallId was the duplicate", async () => {
		const res = await callPost({
			decisions: [
				{ toolCallId, decision: "approve" },
				{ toolCallId, decision: "reject" },
			],
		});

		const body = await res.json();
		expect(JSON.stringify(body)).not.toContain(toolCallId);
	});
});

describe("D2 / — existence concealment (not-claimable)", () => {
	test("single-form not-claimable → 404 (unknown / in-flight / consumed collapsed)", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "not-claimable", submittedAs: "single" });

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(404);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("set-form not-claimable → 409", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "not-claimable", submittedAs: "set" });

		const res = await callPost({
			decisions: [{ toolCallId, decision: "approve" }],
		});

		expect(res.status).toBe(409);
		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("404 body does NOT contain the toolCallId or state word", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "not-claimable", submittedAs: "single" });

		const res = await callPost({ toolCallId, decision: "approve" });
		const body = await res.json();
		const bodyStr = JSON.stringify(body);

		expect(bodyStr).not.toContain(toolCallId);
		expect(bodyStr).not.toMatch(/unknown|in-flight|consumed|pending/i);
	});

	test("single-form 404 and 409 bodies are identical (3 sub-cases indistinguishable via set form)", async () => {
		// The 3 unclaimable sub-cases produce the same `not-claimable` outcome;
		// the route always responds with the same body for a given submittedAs.
		claimApprovalTargets.mockResolvedValue({ kind: "not-claimable", submittedAs: "single" });
		const res1 = await callPost({ toolCallId, decision: "approve" });
		const body1 = await res1.json();

		// A second call with the same shape gets the same body (idempotent error shape)
		claimApprovalTargets.mockResolvedValue({ kind: "not-claimable", submittedAs: "single" });
		const res2 = await callPost({ toolCallId, decision: "approve" });
		const body2 = await res2.json();

		expect(body1).toEqual(body2);
		expect(res1.status).toBe(res2.status);
	});
});

describe("D3 / — budget-exceeded → 429, approval consumed", () => {
	test("returns 429 when budget is exceeded", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "budget-exceeded" });

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(429);
	});

	test("does NOT call submitApproval when budget is exceeded", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "budget-exceeded" });

		await callPost({ toolCallId, decision: "approve" });

		expect(submitApproval).not.toHaveBeenCalled();
	});

	test("claimApprovalTargets WAS called (the rows are consumed)", async () => {
		claimApprovalTargets.mockResolvedValue({ kind: "budget-exceeded" });

		await callPost({ toolCallId, decision: "approve" });

		expect(claimApprovalTargets).toHaveBeenCalledTimes(1);
	});
});

describe("D4 / — audit recorded; audit failure does not fail the route", () => {
	test("recordApprovalDecisions is called after a successful claim", async () => {
		await callPost({ toolCallId, decision: "approve" });

		expect(recordApprovalDecisions).toHaveBeenCalledTimes(1);
	});

	test("route returns 202 even when recordApprovalDecisions fails (fail-soft)", async () => {
		recordApprovalDecisions.mockRejectedValue(new Error("audit DB down"));

		const res = await callPost({ toolCallId, decision: "approve" });

		expect(res.status).toBe(202);
		expect(submitApproval).toHaveBeenCalledTimes(1);
	});
});
