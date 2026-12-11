import { type ApiGuardEnv, parseApiGuardEnv } from "@vaz/schemas/api-guard-env";
import type { Session } from "next-auth";
import { auth, toRuntimeContext } from "@/lib/auth";
import { getRateLimitStore, type RateLimitStore } from "@/lib/rate-limit";

/**
 * Access guard for the public, cost-bearing routes `POST /api/chat` and
 * `POST /api/jobs` (spec 016 R1–R3, ADR-0013, CWE-306 / CWE-770).
 *
 * Order matters and is cheapest-first: session (`401`) → rate limit (`429`) →
 * bounded body read (`413`/`400`). Each gate returns a ready `Response`, so a
 * route is `const g = await guardCostRoute(req, …); if (!g.ok) return g.response;`.
 *
 * - AUTH: a missing session is a `401` unless `AUTH_REQUIRED=false` (no IdP in
 *   local dev / E2E). The rate limits below apply either way and cannot be
 *   switched off.
 * - RATE LIMIT: one fixed-window bucket per user id and one per client IP; both
 *   must pass. See `@/lib/rate-limit` for the Redis store and its fallback.
 * - BODY: read through a byte-counting reader, so a missing/lying
 *   `Content-Length` cannot make the route buffer an unbounded body.
 */
/** `auth()` is overloaded (route-handler / middleware forms); pin the no-arg session form. */
const defaultGetSession = (): Promise<Session | null> => auth();

export type GuardScope = "chat" | "jobs";

export interface GuardedRequest {
	ok: true;
	/** The signed-in user, or `null` for an anonymous caller (only when `AUTH_REQUIRED=false`). */
	userId: string | null;
	session: Session | null;
	/** Parsed JSON body (shape-validated by the route's own schema). */
	body: unknown;
}

export interface GuardDenied {
	ok: false;
	response: Response;
}

export interface AccessGuardDeps {
	env?: ApiGuardEnv;
	store?: RateLimitStore;
	getSession?: () => Promise<Session | null>;
}

/**
 * The client IP: the `x-forwarded-for` entry `TRUSTED_PROXY_HOPS` places from the
 * right (each trusted proxy appends the peer it saw, so anything the client put
 * on the left is ignored). With no trusted proxy (the default, `0`) no header is
 * read at all: a client that reaches the app directly writes those headers itself,
 * so trusting them would let it pick its own bucket. `x-real-ip` is never read for
 * the same reason (it cannot be verified). Only set `TRUSTED_PROXY_HOPS` behind a
 * proxy that overwrites/appends `x-forwarded-for`.
 */
export function resolveClientIp(headers: Headers, trustedProxyHops: number): string {
	if (trustedProxyHops > 0) {
		const forwarded = headers.get("x-forwarded-for");
		if (forwarded) {
			const hops = forwarded
				.split(",")
				.map((part) => part.trim())
				.filter(Boolean);
			const picked = hops[hops.length - trustedProxyHops];
			if (picked) return picked;
		}
	}
	return "unknown";
}

function tooMany(resetInSeconds: number): Response {
	return Response.json(
		{ error: "Too many requests" },
		{ status: 429, headers: { "Retry-After": String(resetInSeconds) } },
	);
}

async function readJsonBody(
	req: Request,
	maxBytes: number,
): Promise<{ ok: true; body: unknown } | GuardDenied> {
	const tooLarge: GuardDenied = {
		ok: false,
		response: Response.json(
			{ error: `Request body must not exceed ${maxBytes} bytes` },
			{ status: 413 },
		),
	};
	const declared = Number(req.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > maxBytes) return tooLarge;

	const chunks: Uint8Array[] = [];
	let received = 0;
	if (req.body) {
		const reader = req.body.getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			received += value.byteLength;
			if (received > maxBytes) {
				await reader.cancel();
				return tooLarge;
			}
			chunks.push(value);
		}
	}
	const text = new TextDecoder().decode(
		chunks.length === 1 ? chunks[0] : Buffer.concat(chunks.map((c) => Buffer.from(c))),
	);
	try {
		return { ok: true, body: JSON.parse(text) };
	} catch {
		return {
			ok: false,
			response: Response.json({ error: "Request body must be valid JSON" }, { status: 400 }),
		};
	}
}

export async function guardCostRoute(
	req: Request,
	options: { scope: GuardScope; maxBodyBytes: number },
	deps: AccessGuardDeps = {},
): Promise<GuardedRequest | GuardDenied> {
	const env = deps.env ?? parseApiGuardEnv();
	const session = await (deps.getSession ?? defaultGetSession)();
	const { userId } = toRuntimeContext(session);

	if (userId === null && env.AUTH_REQUIRED) {
		return { ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
	}

	const limit =
		options.scope === "chat" ? env.RATE_LIMIT_CHAT_PER_WINDOW : env.RATE_LIMIT_JOBS_PER_WINDOW;
	const store = deps.store ?? getRateLimitStore();
	const ip = resolveClientIp(req.headers, env.TRUSTED_PROXY_HOPS);
	// An unresolvable IP is one shared bucket. That is right for anonymous callers
	// (strictest side), but would throttle every signed-in user together, so those
	// are limited by their own user bucket only.
	const keys: string[] = [];
	if (ip !== "unknown" || userId === null) keys.push(`rl:${options.scope}:ip:${ip}`);
	if (userId !== null) keys.push(`rl:${options.scope}:user:${userId}`);
	for (const key of keys) {
		const hit = await store.hit(key, env.RATE_LIMIT_WINDOW_SECONDS);
		if (hit.count > limit) return { ok: false, response: tooMany(hit.resetInSeconds) };
	}

	const body = await readJsonBody(req, options.maxBodyBytes);
	if (!body.ok) return body;
	return { ok: true, userId, session, body: body.body };
}
