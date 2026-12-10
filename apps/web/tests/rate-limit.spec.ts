import {
	createFailoverRateLimitStore,
	createMemoryRateLimitStore,
	createRedisRateLimitStore,
} from "@/lib/rate-limit";

/** Spec 016 R2: fixed-window counters, and a Redis outage must not open the limit. */

describe("createMemoryRateLimitStore", () => {
	test("counts within a window and restarts it after the window passes", async () => {
		let t = 1_000_000;
		const store = createMemoryRateLimitStore(() => t);

		expect((await store.hit("k", 60)).count).toBe(1);
		expect((await store.hit("k", 60)).count).toBe(2);
		expect((await store.hit("other", 60)).count).toBe(1);

		t += 61_000;
		expect((await store.hit("k", 60)).count).toBe(1);
	});

	test("reports the seconds left in the window, at least 1", async () => {
		let t = 0;
		const store = createMemoryRateLimitStore(() => t);
		await store.hit("k", 60);
		t = 59_900;

		expect((await store.hit("k", 60)).resetInSeconds).toBe(1);
	});
});

describe("createMemoryRateLimitStore bounds", () => {
	test("refuses unknown keys at the ceiling instead of evicting live counters", async () => {
		const t = 0;
		const store = createMemoryRateLimitStore(() => t, 3);
		await store.hit("a", 60);
		await store.hit("b", 60);
		await store.hit("c", 60);

		const refused = await store.hit("d", 60);

		expect(refused.count).toBe(Number.MAX_SAFE_INTEGER);
		// A live key keeps counting; nothing was evicted to make room.
		expect((await store.hit("a", 60)).count).toBe(2);
	});

	test("frees room once the oldest windows expire, without scanning live entries", async () => {
		let t = 0;
		const store = createMemoryRateLimitStore(() => t, 2);
		await store.hit("a", 60);
		await store.hit("b", 60);
		t = 61_000;

		expect((await store.hit("c", 60)).count).toBe(1);
		expect((await store.hit("a", 60)).count).toBe(1);
	});
});

describe("createRedisRateLimitStore", () => {
	test("runs INCR, EXPIRE NX and TTL in one transaction and maps the reply", async () => {
		const calls: string[] = [];
		const tx = {
			incr: (k: string) => calls.push(`incr ${k}`),
			expire: (k: string, s: number, m: string) => calls.push(`expire ${k} ${s} ${m}`),
			ttl: (k: string) => calls.push(`ttl ${k}`),
			exec: async () => [3, 1, 42],
		};
		const store = createRedisRateLimitStore(async () => ({ multi: () => tx }));

		expect(await store.hit("k", 60)).toEqual({ count: 3, resetInSeconds: 42 });
		expect(calls).toEqual(["incr k", "expire k 60 NX", "ttl k"]);
	});
});

describe("createFailoverRateLimitStore", () => {
	test("counts in the fallback (never unlimited) while the primary is down, then retries it", async () => {
		let t = 0;
		const primary = { hit: vi.fn().mockRejectedValue(new Error("redis down")) };
		const onFallback = vi.fn();
		const store = createFailoverRateLimitStore(
			primary,
			createMemoryRateLimitStore(() => t),
			onFallback,
			5_000,
			() => t,
		);

		expect((await store.hit("k", 60)).count).toBe(1);
		expect((await store.hit("k", 60)).count).toBe(2);
		// Within the cool-down the primary is not hammered.
		expect(primary.hit).toHaveBeenCalledTimes(1);
		expect(onFallback).toHaveBeenCalledTimes(1);

		t = 6_000;
		primary.hit.mockResolvedValue({ count: 1, resetInSeconds: 60 });
		expect(await store.hit("k", 60)).toEqual({ count: 1, resetInSeconds: 60 });
	});
});
