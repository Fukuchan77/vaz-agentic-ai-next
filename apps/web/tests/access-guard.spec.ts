import { parseApiGuardEnv } from "@vaz/schemas/api-guard-env";
import { guardCostRoute, resolveClientIp } from "@/lib/access-guard";
import { createMemoryRateLimitStore } from "@/lib/rate-limit";

vi.mock("@/lib/auth", () => ({
	auth: vi.fn(),
	toRuntimeContext: (s: { user?: { id?: string } } | null) => ({
		userId: s?.user?.id ?? null,
		role: null,
	}),
}));

/** Spec 016 R1-R3: the gate order is session -> rate limit -> bounded body. */

const post = (body: BodyInit, headers: Record<string, string> = {}) =>
	new Request("http://localhost/x", { method: "POST", body, headers });

describe("resolveClientIp", () => {
	test("takes the entry TRUSTED_PROXY_HOPS places from the right", () => {
		const h = new Headers({ "x-forwarded-for": "6.6.6.6, 1.1.1.1, 10.0.0.1" });
		expect(resolveClientIp(h, 1)).toBe("10.0.0.1");
		expect(resolveClientIp(h, 2)).toBe("1.1.1.1");
	});

	test("does not read the header at all with no trusted proxy", () => {
		const h = new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "7.7.7.7" });
		expect(resolveClientIp(h, 0)).toBe("unknown");
	});

	test("falls back to x-real-ip, then to the shared 'unknown' bucket", () => {
		expect(resolveClientIp(new Headers({ "x-real-ip": "7.7.7.7" }), 1)).toBe("7.7.7.7");
		expect(resolveClientIp(new Headers(), 1)).toBe("unknown");
	});
});

describe("guardCostRoute", () => {
	const base = { env: parseApiGuardEnv({}) };

	test("401 for an anonymous caller by default, without touching the store", async () => {
		const store = { hit: vi.fn() };
		const g = await guardCostRoute(
			post("{}"),
			{ scope: "chat", maxBodyBytes: 100 },
			{ ...base, store, getSession: async () => null },
		);
		expect(g.ok).toBe(false);
		if (!g.ok) expect(g.response.status).toBe(401);
		expect(store.hit).not.toHaveBeenCalled();
	});

	test("an invalid AUTH_REQUIRED value fails closed instead of opening the route", () => {
		expect(() => parseApiGuardEnv({ AUTH_REQUIRED: "flase" })).toThrow();
	});

	test("413 when the stream exceeds the cap even with no Content-Length", async () => {
		const g = await guardCostRoute(
			post(JSON.stringify({ a: "x".repeat(200) })),
			{ scope: "jobs", maxBodyBytes: 100 },
			{
				env: parseApiGuardEnv({ AUTH_REQUIRED: "false" }),
				store: createMemoryRateLimitStore(),
				getSession: async () => null,
			},
		);
		expect(g.ok).toBe(false);
		if (!g.ok) expect(g.response.status).toBe(413);
	});

	test("passes a valid signed-in request through with its parsed body", async () => {
		const g = await guardCostRoute(
			post(JSON.stringify({ hello: "world" })),
			{ scope: "chat", maxBodyBytes: 1000 },
			{
				...base,
				store: createMemoryRateLimitStore(),
				getSession: async () => ({ user: { id: "u1" }, expires: "" }) as never,
			},
		);
		expect(g).toMatchObject({ ok: true, userId: "u1", body: { hello: "world" } });
	});

	test("counts the per-user and per-IP buckets separately", async () => {
		const keys: string[] = [];
		const store = {
			hit: async (key: string) => {
				keys.push(key);
				return { count: 1, resetInSeconds: 60 };
			},
		};
		await guardCostRoute(
			post("{}", { "x-forwarded-for": "8.8.8.8" }),
			{ scope: "chat", maxBodyBytes: 100 },
			{ ...base, store, getSession: async () => ({ user: { id: "u1" }, expires: "" }) as never },
		);
		expect(keys).toEqual(["rl:chat:ip:8.8.8.8", "rl:chat:user:u1"]);
	});
});
