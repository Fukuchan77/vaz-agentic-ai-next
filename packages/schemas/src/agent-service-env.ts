import { emptyToUndefined } from "@vaz/schemas/env-helpers";
import { z } from "zod";

/**
 * `AGENT_SERVICE_KEY` — the shared secret TS callers of `services/agent`
 * (`@vaz/rag`'s `--via-parser` ingest, `@vaz/evals`' tier2) send as `X-API-Key`
 * (spec 016 R10). The sidecar rejects `/eval/*` and `/parse` without it, and
 * rejects everything when it has no key configured itself.
 *
 * Optional here so a caller can still be constructed without it (the sidecar's
 * 401 is then the failure, with a clear status); same trimming/empty handling as
 * the other leaf env schemas. `min(16)` mirrors `API_SERVICE_KEY`.
 */
export const agentServiceEnvSchema = z.object({
	AGENT_SERVICE_KEY: z.string().trim().min(16).optional(),
});

export type AgentServiceEnv = z.infer<typeof agentServiceEnvSchema>;

/** The headers to send to `services/agent`: `X-API-Key` when a key is configured. */
export function agentServiceAuthHeaders(
	env: Record<string, string | undefined> = process.env,
): Record<string, string> {
	const { AGENT_SERVICE_KEY } = agentServiceEnvSchema.parse({
		AGENT_SERVICE_KEY: emptyToUndefined(env.AGENT_SERVICE_KEY?.trim()),
	});
	return AGENT_SERVICE_KEY ? { "X-API-Key": AGENT_SERVICE_KEY } : {};
}
