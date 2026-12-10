import { parseRedisUrl } from "@vaz/schemas/infra-env";
import { createClient } from "redis";

/**
 * Fixed-window rate-limit counters for the public cost-bearing routes (spec 016
 * R2, ADR-0013). One `hit(key, windowSeconds)` = one request; the store returns
 * how many requests the key has made in the current window and how long until
 * it resets.
 *
 * {@link createRedisRateLimitStore} is the shared store (correct across web
 * instances). {@link createFailoverRateLimitStore} wraps it with a per-process
 * {@link createMemoryRateLimitStore} so that an unreachable Redis degrades the
 * limit to per-instance instead of silently removing it: failing OPEN here would
 * turn a Redis outage into unlimited provider spend.
 *
 * Keys carry only a scope, a user id or an IP — never request content (the
 * privacy contract in `AGENTS.md`).
 */
export interface RateLimitHit {
	/** Requests seen for this key in the current window, including this one. */
	count: number;
	/** Seconds until the window resets (always ≥ 1). */
	resetInSeconds: number;
}

export interface RateLimitStore {
	hit(key: string, windowSeconds: number): Promise<RateLimitHit>;
}

/** Hard ceiling on live keys in the per-process store (memory bound under attack). */
export const MEMORY_STORE_MAX_KEYS = 10_000;

/**
 * Per-process counters. Also the fallback when Redis is unreachable, so it must
 * stay bounded and O(1) per hit: the Map is insertion-ordered and every window
 * has the same length, so expired entries are always at the front and are pruned
 * from there (amortized O(1), no full scan). At the key ceiling an unknown key is
 * refused (reported as over any limit, i.e. `429`) instead of evicting a live
 * counter, which would let a flood of fresh keys reset everyone else's window.
 */
export function createMemoryRateLimitStore(
	now: () => number = Date.now,
	maxKeys: number = MEMORY_STORE_MAX_KEYS,
): RateLimitStore {
	const windows = new Map<string, { count: number; resetAt: number }>();
	return {
		async hit(key, windowSeconds) {
			const t = now();
			for (const [k, w] of windows) {
				if (w.resetAt > t) break;
				windows.delete(k);
			}
			let entry = windows.get(key);
			if (!entry) {
				if (windows.size >= maxKeys) {
					return { count: Number.MAX_SAFE_INTEGER, resetInSeconds: windowSeconds };
				}
				entry = { count: 0, resetAt: t + windowSeconds * 1000 };
				windows.set(key, entry);
			}
			entry.count += 1;
			return {
				count: entry.count,
				resetInSeconds: Math.max(1, Math.ceil((entry.resetAt - t) / 1000)),
			};
		},
	};
}

type RedisLike = {
	multi(): {
		incr(key: string): unknown;
		expire(key: string, seconds: number, mode: "NX"): unknown;
		ttl(key: string): unknown;
		exec(): Promise<unknown[]>;
	};
};

/** Redis-backed counters: `INCR` + `EXPIRE … NX` + `TTL` in one transaction. */
export function createRedisRateLimitStore(getClient: () => Promise<RedisLike>): RateLimitStore {
	return {
		async hit(key, windowSeconds) {
			const client = await getClient();
			const tx = client.multi();
			tx.incr(key);
			tx.expire(key, windowSeconds, "NX");
			tx.ttl(key);
			const [count, , ttl] = (await tx.exec()) as [number, unknown, number];
			return { count, resetInSeconds: ttl > 0 ? ttl : windowSeconds };
		},
	};
}

/** Use `primary`; on any error, count in `fallback` (and say so once per outage). */
export function createFailoverRateLimitStore(
	primary: RateLimitStore,
	fallback: RateLimitStore,
	onFallback: (error: unknown) => void = () => {},
	cooldownMs = 5_000,
	now: () => number = Date.now,
): RateLimitStore {
	let skipPrimaryUntil = 0;
	return {
		async hit(key, windowSeconds) {
			if (now() >= skipPrimaryUntil) {
				try {
					return await primary.hit(key, windowSeconds);
				} catch (error) {
					skipPrimaryUntil = now() + cooldownMs;
					onFallback(error);
				}
			}
			return fallback.hit(key, windowSeconds);
		},
	};
}

const REDIS_TIMEOUT_MS = 1_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("rate-limit redis timeout")), ms);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			},
		);
	});
}

let defaultStore: RateLimitStore | undefined;

function makeRedisClient() {
	return createClient({
		url: parseRedisUrl(process.env),
		// No background reconnect loop: a dead Redis is handled by the failover
		// store, and the next attempt after the cool-down builds a fresh client.
		socket: { connectTimeout: REDIS_TIMEOUT_MS, reconnectStrategy: false },
	});
}
type RedisClient = ReturnType<typeof makeRedisClient>;
let redisClient: RedisClient | undefined;

async function getRedisClient(): Promise<RedisClient> {
	if (!redisClient) {
		const client = makeRedisClient();
		client.on("error", () => {
			// Surfaced through `hit()` rejecting; keep node-redis from throwing on an
			// unhandled 'error' event.
			if (redisClient === client) redisClient = undefined;
		});
		redisClient = client;
		try {
			await withTimeout(client.connect(), REDIS_TIMEOUT_MS);
		} catch (error) {
			if (redisClient === client) redisClient = undefined;
			client.destroy();
			throw error;
		}
	}
	return redisClient;
}

/** The process-wide store: Redis with a per-process fallback. */
export function getRateLimitStore(): RateLimitStore {
	defaultStore ??= createFailoverRateLimitStore(
		createRedisRateLimitStore(async () => {
			const real = await getRedisClient();
			// Bound each command too: a half-open socket must not stall a request.
			return {
				multi() {
					const tx = real.multi();
					return {
						incr: (key: string) => tx.incr(key),
						expire: (key: string, seconds: number, mode: "NX") => tx.expire(key, seconds, mode),
						ttl: (key: string) => tx.ttl(key),
						exec: () => withTimeout(tx.exec(), REDIS_TIMEOUT_MS) as Promise<unknown[]>,
					};
				},
			};
		}),
		createMemoryRateLimitStore(),
		(error) => {
			console.warn(
				"Rate-limit Redis unavailable; counting per instance until it recovers",
				error instanceof Error ? error.message : String(error),
			);
		},
	);
	return defaultStore;
}
