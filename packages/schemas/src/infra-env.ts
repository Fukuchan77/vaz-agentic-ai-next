import { emptyToUndefined } from "@vaz/schemas/env-helpers";
import { z } from "zod";

/**
 * A Redis URL that carries a password. There is no default: a fallback such as
 * `redis://redis:6379` would connect without authentication. The messages never
 * include the value, which holds the secret.
 */
const redisUrlSchema = z
	.string("REDIS_URL is required")
	.trim()
	.refine(
		(value) => {
			const url = URL.parse(value);
			return (url?.protocol === "redis:" || url?.protocol === "rediss:") && url.password !== "";
		},
		{ error: "REDIS_URL must be a redis:// or rediss:// URL with a password" },
	);

/**
 * Schema for infrastructure environment variables: `DATABASE_URL` and
 * `REDIS_URL`, both required. Same shape as `aiEnvSchema`/`authEnvSchema`: a
 * leaf-level `z.object` + `parse<Name>Env`. A process that needs only one of
 * them uses {@link parseDatabaseUrl} or {@link parseRedisUrl}, so the other
 * stays optional for it.
 *
 * The schema does not own the user-facing error message for `DATABASE_URL`:
 * each caller catches a parse failure and raises its own contextual message.
 */
export const infraEnvSchema = z.object({
	DATABASE_URL: z.string().trim().min(1),
	REDIS_URL: redisUrlSchema,
});

export type InfraEnv = z.infer<typeof infraEnvSchema>;

export function parseInfraEnv(env: Record<string, string | undefined> = process.env): InfraEnv {
	return infraEnvSchema.parse({
		DATABASE_URL: emptyToUndefined(env.DATABASE_URL),
		REDIS_URL: emptyToUndefined(env.REDIS_URL?.trim()),
	});
}

/** Reads only `DATABASE_URL`, for processes that never open Redis. */
export function parseDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
	return infraEnvSchema.pick({ DATABASE_URL: true }).parse({
		DATABASE_URL: emptyToUndefined(env.DATABASE_URL),
	}).DATABASE_URL;
}

/** Reads only `REDIS_URL`, for callers with no `DATABASE_URL` dependency of their own. */
export function parseRedisUrl(env: Record<string, string | undefined> = process.env): string {
	return infraEnvSchema.pick({ REDIS_URL: true }).parse({
		REDIS_URL: emptyToUndefined(env.REDIS_URL?.trim()),
	}).REDIS_URL;
}
