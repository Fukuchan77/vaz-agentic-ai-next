import { emptyToUndefined } from "@vaz/schemas/env-helpers";
import { z } from "zod";

/**
 * Schema for AI-provider environment variables.
 * Validated with Zod v4 at startup to catch misconfiguration before runtime.
 */
export const aiEnvSchema = z.object({
	AI_PROVIDER: z.enum(["anthropic", "openai", "ollama"]).default("anthropic"),
	ANTHROPIC_MODEL: z.string().min(1).default("claude-opus-5-5"),
	OPENAI_MODEL: z.string().min(1).default("gpt-6-sol"),
	OLLAMA_BASE_URL: z.url().default("http://localhost:11434/v1"),
	OLLAMA_MODEL: z.string().min(1).default("granite4.2:latest"),
	// Embedding provider config (R2.3, Phase 2). Default local Ollama so corpus
	// text never leaves the host. Only `ollama` is implemented today (matching
	// `@vaz/config#resolveEmbeddingModel`); future providers (OpenAI/Voyage)
	// extend this enum and that resolver's switch together. The embedding model
	// default duplicates `@vaz/config`'s `DEFAULT_EMBEDDING_MODEL_ID` for the
	// same leaf-can't-import-config reason as the chat model defaults (ADR-5).
	AI_EMBEDDING_PROVIDER: z.enum(["ollama"]).default("ollama"),
	AI_EMBEDDING_MODEL: z.string().min(1).default("nomic-embed-text"),
	// Cumulative input+output token ceiling for a single chat run (R1.3). The
	// budget predicate in `@vaz/agents`' `buildStreamTextOptions` OR's this
	// against `isStepCount(MAX_STEPS)` in `stopWhen` (ADR-A). Conservative
	// default so pre-existing deployments aren't cut off mid-conversation.
	CHAT_TOKEN_BUDGET: z.coerce.number().int().positive().default(200_000),
	// Cumulative input+output token ceiling across all steps of a durable supervisor job (R7.4).
	// Read by approval decision logic in `apps/web/src/lib/approvals.ts` (C-10).
	JOB_TOKEN_BUDGET: z.coerce.number().int().positive().default(200_000),
	// HMAC key the AI SDK uses to sign/verify `tool-approval-request`s (X-9).
	// Optional so an unset deployment keeps the SDK's documented
	// backward-compatible behaviour, but NOT free of consequence: without it the
	// stateless chat path re-synthesizes an approval request from whatever
	// `approval.id` the client sends, so the HITL gate degrades to a rubber
	// stamp. `@vaz/agents`' `buildStreamTextOptions` warns when it resolves to
	// `undefined` — and, since spec 016 R6, throws outright in production.
	// Validated here (rather than read as a bare `process.env`
	// lookup) so every env read in the workspace goes through one schema.
	TOOL_APPROVAL_SECRET: z.string().min(1).optional(),
	// Only read to decide whether an unset `TOOL_APPROVAL_SECRET` is fatal (spec 016
	// R6 / review H1): `buildStreamTextOptions` refuses to start a chat run when
	// `NODE_ENV === "production"` and the secret is unset.
	NODE_ENV: z.string().optional(),
});

export type AiEnv = z.infer<typeof aiEnvSchema>;

export function parseAiEnv(env: Record<string, string | undefined> = process.env): AiEnv {
	return aiEnvSchema.parse({
		AI_PROVIDER: emptyToUndefined(env.AI_PROVIDER),
		ANTHROPIC_MODEL: emptyToUndefined(env.ANTHROPIC_MODEL),
		OPENAI_MODEL: emptyToUndefined(env.OPENAI_MODEL),
		OLLAMA_BASE_URL: emptyToUndefined(env.OLLAMA_BASE_URL),
		OLLAMA_MODEL: emptyToUndefined(env.OLLAMA_MODEL),
		AI_EMBEDDING_PROVIDER: emptyToUndefined(env.AI_EMBEDDING_PROVIDER),
		AI_EMBEDDING_MODEL: emptyToUndefined(env.AI_EMBEDDING_MODEL),
		CHAT_TOKEN_BUDGET: emptyToUndefined(env.CHAT_TOKEN_BUDGET),
		JOB_TOKEN_BUDGET: emptyToUndefined(env.JOB_TOKEN_BUDGET),
		TOOL_APPROVAL_SECRET: emptyToUndefined(env.TOOL_APPROVAL_SECRET),
		NODE_ENV: emptyToUndefined(env.NODE_ENV),
	});
}
