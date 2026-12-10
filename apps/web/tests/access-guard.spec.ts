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

	test("never trusts x-real-ip, and falls back to the shared 'unknown' bucket", () => {
		expect(resolveClientIp(new Headers({ "x-real-ip": "7.7.7.7" }), 1)).toBe("unknown");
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

	test("a direct client cannot pick its own bucket with a forged header (default hops=0)", async () => {
		const hits: string[] = [];
		const store = {
			hit: async (key: string) => {
				hits.push(key);
				return { count: 1, resetInSeconds: 60 };
			},
		};
		for (const forged of ["1.1.1.1", "2.2.2.2"]) {
			await guardCostRoute(
				post("{}", { "x-forwarded-for": forged, "x-real-ip": forged }),
				{ scope: "chat", maxBodyBytes: 100 },
				{ env: parseApiGuardEnv({ AUTH_REQUIRED: "false" }), store, getSession: async () => null },
			);
		}
		expect(hits).toEqual(["rl:chat:ip:unknown", "rl:chat:ip:unknown"]);
	});

	test("a signed-in user is limited by their user bucket only when the IP is unknown", async () => {
		const hits: string[] = [];
		const store = {
			hit: async (key: string) => {
				hits.push(key);
				return { count: 1, resetInSeconds: 60 };
			},
		};
		await guardCostRoute(
			post("{}"),
			{ scope: "jobs", maxBodyBytes: 100 },
			{ ...base, store, getSession: async () => ({ user: { id: "u1" }, expires: "" }) as never },
		);
		expect(hits).toEqual(["rl:jobs:user:u1"]);
	});

	test("AUTH_REQUIRED=false is refused in production unless E2E_ALLOW_ANONYMOUS=true", () => {
		expect(() => parseApiGuardEnv({ NODE_ENV: "production", AUTH_REQUIRED: "false" })).toThrow(
			/not allowed when NODE_ENV=production/,
		);
		expect(
			parseApiGuardEnv({
				NODE_ENV: "production",
				AUTH_REQUIRED: "false",
				E2E_ALLOW_ANONYMOUS: "true",
			}).AUTH_REQUIRED,
		).toBe(false);
		// Development and test keep the opt-out; production keeps the default.
		expect(
			parseApiGuardEnv({ NODE_ENV: "development", AUTH_REQUIRED: "false" }).AUTH_REQUIRED,
		).toBe(false);
		expect(parseApiGuardEnv({ NODE_ENV: "production" }).AUTH_REQUIRED).toBe(true);
	});

	test("a production guard call with AUTH_REQUIRED=false throws instead of serving anonymously", async () => {
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("AUTH_REQUIRED", "false");
		vi.stubEnv("E2E_ALLOW_ANONYMOUS", "");
		await expect(
			guardCostRoute(
				post("{}"),
				{ scope: "chat", maxBodyBytes: 100 },
				{ getSession: async () => null },
			),
		).rejects.toThrow();
		vi.unstubAllEnvs();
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
			{
				env: parseApiGuardEnv({ TRUSTED_PROXY_HOPS: "1" }),
				store,
				getSession: async () => ({ user: { id: "u1" }, expires: "" }) as never,
			},
		);
		expect(keys).toEqual(["rl:chat:ip:8.8.8.8", "rl:chat:user:u1"]);
	});
});
