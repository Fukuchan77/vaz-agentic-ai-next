import { POST } from "@/app/api/chat/route";

/**
 * Unit coverage for the `/api/chat` route's error handling and auth wiring
 * The agent core and `@/lib/auth` are mocked so we exercise
 * the HTTP adapter in isolation (no model / no network / no real NextAuth):
 * a stream-construction failure must surface as a 500 JSON body rather than an
 * unhandled rejection, symmetric with the 400s the route already returns; and
 * the route must call `auth()`/`toRuntimeContext()` and forward the result
 * into the agent's `deps.runtimeContext`.
 */

const { createChatAgent } = vi.hoisted(() => ({
	createChatAgent: vi.fn(),
}));
const { authMock, toRuntimeContextMock } = vi.hoisted(() => ({
	authMock: vi.fn(),
	toRuntimeContextMock: vi.fn(),
}));

const rl = vi.hoisted(() => ({
	store: undefined as unknown as { hit: (k: string, w: number) => Promise<unknown> },
}));

vi.mock("@vaz/agents/index", () => ({ createChatAgent }));
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/rate-limit")>()),
	getRateLimitStore: () => rl.store,
}));
vi.mock("@/lib/auth", () => ({ auth: authMock, toRuntimeContext: toRuntimeContextMock }));

function jsonRequest(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request("http://localhost/api/chat", {
		method: "POST",
		headers: { "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
}

const validBody = {
	messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }],
};

afterEach(() => {
	vi.unstubAllEnvs();
});

beforeEach(async () => {
	vi.clearAllMocks();
	const { createMemoryRateLimitStore } = await import("@/lib/rate-limit");
	rl.store = createMemoryRateLimitStore();
	// The pre-existing cases below exercise the adapter anonymously; the access
	// guard itself (401 / 429 / 413) is covered in the `access guard` block.
	vi.stubEnv("AUTH_REQUIRED", "false");
	// Unauthenticated by default; individual tests override for a signed-in session.
	authMock.mockResolvedValue(null);
	toRuntimeContextMock.mockReturnValue({ userId: null, role: null });
});

test("returns 500 (not an unhandled throw) when the agent fails to start streaming", async () => {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	createChatAgent.mockReturnValue({
		stream: () => Promise.reject(new Error("model resolution failed")),
	});

	const res = await POST(jsonRequest(validBody));

	expect(res.status).toBe(500);
	expect(await res.json()).toEqual({ error: "Failed to process chat request" });
	errorSpy.mockRestore();
});

test("wires the authenticated session's runtimeContext into the agent's deps", async () => {
	const session = { user: { id: "user_123", role: "admin" } };
	authMock.mockResolvedValue(session);
	toRuntimeContextMock.mockReturnValue({ userId: "user_123", role: "admin" });
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	createChatAgent.mockReturnValue({ stream: () => Promise.reject(new Error("boom")) });

	await POST(jsonRequest(validBody));

	expect(toRuntimeContextMock).toHaveBeenCalledWith(session);
	expect(createChatAgent).toHaveBeenCalledWith(
		expect.objectContaining({ runtimeContext: { userId: "user_123", role: "admin" } }),
	);
	errorSpy.mockRestore();
});

test("wires a null userId/role into deps.runtimeContext when unauthenticated", async () => {
	const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
	createChatAgent.mockReturnValue({ stream: () => Promise.reject(new Error("boom")) });

	await POST(jsonRequest(validBody));

	expect(toRuntimeContextMock).toHaveBeenCalledWith(null);
	expect(createChatAgent).toHaveBeenCalledWith(
		expect.objectContaining({ runtimeContext: { userId: null, role: null } }),
	);
	errorSpy.mockRestore();
});

test("returns 400 for a malformed JSON body (never reaches the agent)", async () => {
	const res = await POST(
		new Request("http://localhost/api/chat", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: "{ not json",
		}),
	);

	expect(res.status).toBe(400);
	expect(createChatAgent).not.toHaveBeenCalled();
});

test("returns 400 when the request fails schema validation", async () => {
	const res = await POST(jsonRequest({ messages: [] }));

	expect(res.status).toBe(400);
	expect(createChatAgent).not.toHaveBeenCalled();
});

test("passes the request's abort signal to the agent", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const stream = vi.fn().mockRejectedValue(new Error("boom"));
	createChatAgent.mockReturnValue({ stream });
	const request = jsonRequest(validBody);

	await POST(request);

	expect(stream).toHaveBeenCalledWith(expect.objectContaining({ abortSignal: request.signal }));
});

test("returns 400 for a file part without reaching the agent", async () => {
	const res = await POST(
		jsonRequest({
			messages: [
				{
					id: "m1",
					role: "user",
					parts: [{ type: "file", mediaType: "image/png", url: "https://example.com/a.png" }],
				},
			],
		}),
	);

	expect(res.status).toBe(400);
	expect(createChatAgent).not.toHaveBeenCalled();
});

describe("access guard", () => {
	const signedIn = () => {
		authMock.mockResolvedValue({ user: { id: "user_1", role: "member" } });
		toRuntimeContextMock.mockReturnValue({ userId: "user_1", role: "member" });
	};

	test("returns 401 without a session by default and never reaches the agent", async () => {
		vi.stubEnv("AUTH_REQUIRED", "");

		const res = await POST(jsonRequest(validBody));

		expect(res.status).toBe(401);
		expect(createChatAgent).not.toHaveBeenCalled();
	});

	test("returns 429 with Retry-After once the per-user window is spent", async () => {
		vi.stubEnv("AUTH_REQUIRED", "true");
		vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
		vi.stubEnv("RATE_LIMIT_CHAT_PER_WINDOW", "2");
		signedIn();
		createChatAgent.mockReturnValue({ stream: () => Promise.reject(new Error("boom")) });
		vi.spyOn(console, "error").mockImplementation(() => {});

		const statuses: number[] = [];
		for (let i = 0; i < 3; i++) {
			statuses.push(
				(await POST(jsonRequest(validBody, { "x-forwarded-for": `9.9.9.${i}` }))).status,
			);
		}

		expect(statuses).toEqual([500, 500, 429]);
		const limited = await POST(jsonRequest(validBody, { "x-forwarded-for": "9.9.9.9" }));
		expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
	});

	test("rate-limits an anonymous caller per IP even when AUTH_REQUIRED=false", async () => {
		vi.stubEnv("TRUSTED_PROXY_HOPS", "1");
		vi.stubEnv("RATE_LIMIT_CHAT_PER_WINDOW", "1");
		createChatAgent.mockReturnValue({ stream: () => Promise.reject(new Error("boom")) });
		vi.spyOn(console, "error").mockImplementation(() => {});

		const first = await POST(jsonRequest(validBody, { "x-forwarded-for": "1.2.3.4" }));
		const second = await POST(jsonRequest(validBody, { "x-forwarded-for": "1.2.3.4" }));
		const other = await POST(jsonRequest(validBody, { "x-forwarded-for": "5.6.7.8" }));

		expect([first.status, second.status, other.status]).toEqual([500, 429, 500]);
	});

	test("returns 413 for a body over the byte cap before parsing it", async () => {
		signedIn();
		const huge = {
			messages: [{ id: "m", role: "user", parts: [{ type: "text", text: "x".repeat(600_000) }] }],
		};

		const res = await POST(jsonRequest(huge));

		expect(res.status).toBe(413);
		expect(createChatAgent).not.toHaveBeenCalled();
	});

	test("returns 400 when messages exceed the count cap", async () => {
		signedIn();
		const message = { id: "m", role: "user", parts: [{ type: "text", text: "hi" }] };

		const res = await POST(jsonRequest({ messages: Array.from({ length: 101 }, () => message) }));

		expect(res.status).toBe(400);
		expect(createChatAgent).not.toHaveBeenCalled();
	});
});
