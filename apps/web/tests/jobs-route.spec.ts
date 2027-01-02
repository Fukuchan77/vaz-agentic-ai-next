import { jobIdSchema } from "@vaz/schemas/workflows";
import { POST } from "@/app/api/jobs/route";

/**
 * Unit coverage for `POST /api/jobs`: validates the body against
 * the shared `SupervisorPlan` contract, submits it to the durable engine, and
 * returns `{ jobId }` without waiting for execution. The engine module and
 * `@/lib/auth` are mocked so this exercises only the HTTP⇔engine adapter — no
 * Inngest SDK, no real NextAuth, no network, symmetric with
 * `chat-route.spec.ts`. `JobRequest.userId` is resolved from the
 * Auth.js session via `auth()`/`toRuntimeContext()`.
 */

const { createInngestEngine, submitJob } = vi.hoisted(() => ({
	createInngestEngine: vi.fn(),
	submitJob: vi.fn(),
}));
const { authMock, toRuntimeContextMock } = vi.hoisted(() => ({
	authMock: vi.fn(),
	toRuntimeContextMock: vi.fn(),
}));

const rl = vi.hoisted(() => ({
	store: undefined as unknown as { hit: (k: string, w: number) => Promise<unknown> },
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/rate-limit")>()),
	getRateLimitStore: () => rl.store,
}));
vi.mock("@vaz/worker/src/inngest", () => ({ createInngestEngine }));
vi.mock("@vaz/worker/src/main", () => ({ submitJob }));
vi.mock("@/lib/auth", () => ({ auth: authMock, toRuntimeContext: toRuntimeContextMock }));

function jsonRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("http://localhost/api/jobs", {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
}

const validBody = {
	goal: "research and summarize",
	steps: [
		{
			stepId: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
			task: { kind: "rag-research", query: "vaz architecture" },
		},
	],
};

const fakeEngine = { createFunction: vi.fn(), send: vi.fn() };

afterEach(() => {
	vi.unstubAllEnvs();
});

beforeEach(async () => {
	vi.clearAllMocks();
	const { createMemoryRateLimitStore } = await import("@/lib/rate-limit");
	rl.store = createMemoryRateLimitStore();
	// Pre-existing cases run anonymously; the access guard has its own block below.
	vi.stubEnv("AUTH_REQUIRED", "false");
	createInngestEngine.mockResolvedValue(fakeEngine);
	submitJob.mockResolvedValue(undefined);
	// Unauthenticated by default; individual tests override for a signed-in session.
	authMock.mockResolvedValue(null);
	toRuntimeContextMock.mockReturnValue({ userId: null, role: null });
});

test("submits the validated plan to the engine and returns a generated jobId", async () => {
	const res = await POST(jsonRequest(validBody));

	expect(res.status).toBe(202);
	const { jobId } = await res.json();
	expect(jobId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	expect(createInngestEngine).toHaveBeenCalledTimes(1);
	expect(submitJob).toHaveBeenCalledWith(fakeEngine, {
		jobId,
		userId: null,
		plan: validBody,
	});
});

test("submits the plan with the authenticated user's id", async () => {
	const session = { user: { id: "user_123", role: "member" } };
	authMock.mockResolvedValue(session);
	toRuntimeContextMock.mockReturnValue({ userId: "user_123", role: "member" });

	const res = await POST(jsonRequest(validBody));

	expect(res.status).toBe(202);
	const { jobId } = await res.json();
	expect(toRuntimeContextMock).toHaveBeenCalledWith(session);
	expect(submitJob).toHaveBeenCalledWith(fakeEngine, {
		jobId,
		userId: "user_123",
		plan: validBody,
	});
});

test("returns 400 for a malformed JSON body (never reaches the engine)", async () => {
	const res = await POST(
		new Request("http://localhost/api/jobs", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{ not json",
		}),
	);

	expect(res.status).toBe(400);
	expect(submitJob).not.toHaveBeenCalled();
});

test("returns 400 when the request fails schema validation (empty steps)", async () => {
	const res = await POST(jsonRequest({ goal: "x", steps: [] }));

	expect(res.status).toBe(400);
	expect(submitJob).not.toHaveBeenCalled();
});

describe("Idempotency-Key header (adversarial-review fix)", () => {
	const key = "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d";

	const submit = async (body: unknown, idempotencyKey: string = key): Promise<string> => {
		const res = await POST(jsonRequest(body, { "Idempotency-Key": idempotencyKey }));
		expect(res.status).toBe(202);
		return (await res.json()).jobId;
	};
	const asUser = (userId: string) => {
		authMock.mockResolvedValue({ user: { id: userId, role: "member" } });
		toRuntimeContextMock.mockReturnValue({ userId, role: "member" });
	};

	test("a retry of the same submission gets the same jobId, which is a valid UUID", async () => {
		const first = await submit(validBody);

		expect(await submit(validBody, key.toUpperCase())).toBe(first);
		expect(jobIdSchema.safeParse(first).success).toBe(true);
		expect(submitJob).toHaveBeenCalledWith(fakeEngine, {
			jobId: first,
			userId: null,
			plan: validBody,
		});
	});

	test("never uses the client-supplied key as the jobId", async () => {
		expect(await submit(validBody)).not.toBe(key);
	});

	test("a different plan under a reused key is a different job, not a silent drop", async () => {
		const first = await submit(validBody);

		expect(await submit({ ...validBody, goal: "something else" })).not.toBe(first);
	});

	test("two callers sending the same key do not share a job", async () => {
		asUser("user_a");
		const first = await submit(validBody);
		asUser("user_b");

		expect(await submit(validBody)).not.toBe(first);
	});

	test("returns 400 for a malformed Idempotency-Key header (never reaches the engine)", async () => {
		const res = await POST(jsonRequest(validBody, { "Idempotency-Key": "not-a-uuid" }));

		expect(res.status).toBe(400);
		expect(submitJob).not.toHaveBeenCalled();
	});

	test("falls back to a generated jobId when the header is absent", async () => {
		const res = await POST(jsonRequest(validBody));

		const { jobId } = await res.json();
		expect(jobId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	});
});

test("returns 500 (not an unhandled throw) when engine submission fails", async () => {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	submitJob.mockRejectedValue(new Error("engine unavailable"));

	const res = await POST(jsonRequest(validBody));

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "Failed to submit job" });
	errorSpy.mockRestore();
});

describe("access guard", () => {
	const signedIn = () => {
		authMock.mockResolvedValue({ user: { id: "user_1", role: "member" } });
		toRuntimeContextMock.mockReturnValue({ userId: "user_1", role: "member" });
	};

	test("returns 401 without a session by default and never reaches the engine", async () => {
		vi.stubEnv("AUTH_REQUIRED", "");

		const res = await POST(jsonRequest(validBody));

		expect(res.status).toBe(401);
		expect(createInngestEngine).not.toHaveBeenCalled();
		expect(submitJob).not.toHaveBeenCalled();
	});

	test("returns 429 once the per-user window is spent", async () => {
		vi.stubEnv("AUTH_REQUIRED", "true");
		vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
		vi.stubEnv("RATE_LIMIT_JOBS_PER_WINDOW", "2");
		signedIn();

		const statuses: number[] = [];
		for (let i = 0; i < 3; i++) {
			statuses.push(
				(await POST(jsonRequest(validBody, { "x-forwarded-for": `9.9.9.${i}` }))).status,
			);
		}

		expect(statuses).toEqual([202, 202, 429]);
		expect(submitJob).toHaveBeenCalledTimes(2);
	});

	test("ignores a client-prepended x-forwarded-for entry (one trusted proxy hop)", async () => {
		vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
		vi.stubEnv("RATE_LIMIT_JOBS_PER_WINDOW", "1");

		const first = await POST(jsonRequest(validBody, { "x-forwarded-for": "6.6.6.1, 10.0.0.1" }));
		const second = await POST(jsonRequest(validBody, { "x-forwarded-for": "6.6.6.2, 10.0.0.1" }));

		expect([first.status, second.status]).toEqual([202, 429]);
	});

	test("returns 413 for a body over the byte cap", async () => {
		signedIn();

		const res = await POST(jsonRequest({ ...validBody, goal: "x".repeat(300_000) }));

		expect(res.status).toBe(413);
		expect(submitJob).not.toHaveBeenCalled();
	});

	test("returns 400 when goal or instructions exceed their caps", async () => {
		signedIn();
		const step = (task: unknown) => ({ stepId: "3fa85f64-5717-4562-b3fc-2c963f66afa6", task });

		const longGoal = await POST(jsonRequest({ ...validBody, goal: "x".repeat(2_001) }));
		const longInstructions = await POST(
			jsonRequest({
				goal: "g",
				steps: [step({ kind: "document-generation", instructions: "x".repeat(20_001) })],
			}),
		);

		expect([longGoal.status, longInstructions.status]).toEqual([400, 400]);
		expect(submitJob).not.toHaveBeenCalled();
	});
});
