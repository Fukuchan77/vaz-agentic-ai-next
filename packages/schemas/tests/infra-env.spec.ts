import {
	infraEnvSchema,
	parseDatabaseUrl,
	parseInfraEnv,
	parseRedisUrl,
} from "@vaz/schemas/infra-env";

/**
 * Infra env schema: single-sources `DATABASE_URL` (required, no
 * sensible default) and `REDIS_URL` (required, with a password; no default) — same shape as `aiEnvSchema`/`authEnvSchema`. The schema only
 * guarantees required-ness/shape; call sites (`apps/web/src/lib/db.ts`,
 * `apps/worker/src/start.ts`, `packages/rag/bin/ingest.ts`) catch a parse
 * failure and raise their own pre-existing contextual message (
 * refactor-only — verified by each call site's own spec, not here).
 */
describe("parseInfraEnv", () => {
	test("trims a padded DATABASE_URL and REDIS_URL", () => {
		expect(
			parseInfraEnv({
				DATABASE_URL: "  postgres://vaz:vaz@db:5432/vaz  ",
				REDIS_URL: "  redis://:pw@cache:6379  ",
			}),
		).toEqual({
			DATABASE_URL: "postgres://vaz:vaz@db:5432/vaz",
			REDIS_URL: "redis://:pw@cache:6379",
		});
	});

	test("throws when DATABASE_URL is missing", () => {
		expect(() => parseInfraEnv({})).toThrow();
	});

	test("throws when DATABASE_URL is an empty string", () => {
		expect(() => parseInfraEnv({ DATABASE_URL: "" })).toThrow();
	});

	test("throws when DATABASE_URL is blank (whitespace only)", () => {
		expect(() => parseInfraEnv({ DATABASE_URL: "   " })).toThrow();
	});

	test.each([
		["unset", undefined],
		["empty", ""],
		["without a password", "redis://redis:6379"],
		["with a user name only", "redis://user@redis:6379"],
		["not a Redis URL", "http://:pw@redis:6379"],
		["not a URL", "redis"],
	])("rejects a REDIS_URL that is %s", (_name, REDIS_URL) => {
		expect(() => parseInfraEnv({ DATABASE_URL: "postgres://x/y", REDIS_URL })).toThrow(/REDIS_URL/);
	});

	test("does not echo the rejected value", () => {
		expect(() => parseRedisUrl({ REDIS_URL: "http://:s3cret@redis" })).toThrow(
			expect.objectContaining({ message: expect.not.stringContaining("s3cret") }),
		);
	});
});

describe("parseDatabaseUrl", () => {
	test("does not require REDIS_URL", () => {
		expect(parseDatabaseUrl({ DATABASE_URL: " postgres://x/y " })).toBe("postgres://x/y");
	});
});

describe("infraEnvSchema", () => {
	test("exposes DATABASE_URL and REDIS_URL fields", () => {
		expect(Object.keys(infraEnvSchema.shape)).toEqual(
			expect.arrayContaining(["DATABASE_URL", "REDIS_URL"]),
		);
	});
});

/**
 * `parseRedisUrl` — a narrower reader over the same schema's REDIS_URL
 * field for callers that only need Redis config (`apps/web/src/app/api/jobs/
 * [id]/stream/route.ts`'s `resolveRedisUrl`): it must never require
 * `DATABASE_URL`, since that route has no direct DB dependency of its own.
 */
describe("parseRedisUrl", () => {
	test("accepts rediss:// without requiring DATABASE_URL", () => {
		expect(parseRedisUrl({ REDIS_URL: "rediss://:pw@cache:6380" })).toBe("rediss://:pw@cache:6380");
	});

	test("returns a trimmed custom REDIS_URL", () => {
		expect(parseRedisUrl({ REDIS_URL: "  redis://:pw@cache:6379  " })).toBe(
			"redis://:pw@cache:6379",
		);
	});
});
