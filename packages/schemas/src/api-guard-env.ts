import { emptyToUndefined } from "@vaz/schemas/env-helpers";
import { z } from "zod";

/**
 * Env for the public cost-bearing routes' access guard (spec 016, ADR-0013):
 * `apps/web/src/lib/access-guard.ts` reads it for `POST /api/chat` and
 * `POST /api/jobs`.
 *
 * - `AUTH_REQUIRED` defaults to `"true"`: a missing Auth.js session is a `401`.
 *   Only an explicit `"false"` allows anonymous callers (local dev / E2E, where
 *   there is no IdP tenant). Anything else fails the parse, so a typo cannot
 *   silently open the routes.
 * - Rate limits are fixed-window counters, one bucket per user id and one per IP.
 *   There is deliberately no switch that turns them off.
 * - `TRUSTED_PROXY_HOPS` is how many reverse proxies append to `x-forwarded-for`
 *   in front of the app; the client IP is the entry that many places from the
 *   right, so a value the client prepends is ignored. `0` means no proxy: the
 *   header is not trusted at all.
 */
export const apiGuardEnvSchema = z.object({
	AUTH_REQUIRED: z
		.enum(["true", "false"])
		.default("true")
		.transform((value) => value === "true"),
	RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().max(3600).default(60),
	RATE_LIMIT_CHAT_PER_WINDOW: z.coerce.number().int().positive().default(30),
	RATE_LIMIT_JOBS_PER_WINDOW: z.coerce.number().int().positive().default(6),
	TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(1),
});

export type ApiGuardEnv = z.infer<typeof apiGuardEnvSchema>;

export function parseApiGuardEnv(
	env: Record<string, string | undefined> = process.env,
): ApiGuardEnv {
	return apiGuardEnvSchema.parse({
		AUTH_REQUIRED: emptyToUndefined(env.AUTH_REQUIRED?.trim().toLowerCase()),
		RATE_LIMIT_WINDOW_SECONDS: emptyToUndefined(env.RATE_LIMIT_WINDOW_SECONDS),
		RATE_LIMIT_CHAT_PER_WINDOW: emptyToUndefined(env.RATE_LIMIT_CHAT_PER_WINDOW),
		RATE_LIMIT_JOBS_PER_WINDOW: emptyToUndefined(env.RATE_LIMIT_JOBS_PER_WINDOW),
		TRUSTED_PROXY_HOPS: emptyToUndefined(env.TRUSTED_PROXY_HOPS),
	});
}
