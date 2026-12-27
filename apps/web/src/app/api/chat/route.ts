import { type AgentDeps, createChatAgent } from "@vaz/agents/index";
import { createConsoleLogger } from "@vaz/config/logger";
import { chatRequestSchema } from "@vaz/schemas/chat";
import { MAX_CHAT_BODY_BYTES } from "@vaz/schemas/request-limits";
import { createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { guardCostRoute } from "@/lib/access-guard";
import { createAuditSink } from "@/lib/audit";
import { toRuntimeContext } from "@/lib/auth";
import { getWebDb } from "@/lib/db";

/**
 * `POST /api/chat` — thin HTTP⇔Agent adapter.
 *
 * The route owns only HTTP concerns: validate the request body with the shared
 * Zod contract, construct the agent's runtime `deps`, then hand off to
 * `@vaz/agents`. Orchestration (model resolution, tools, stop condition) lives
 * in `createChatAgent`, not here. The returned agent stream is bridged through
 * `toUIMessageStream` → `createUIMessageStreamResponse` to keep the exact same
 * `useChat`-compatible response shape as before the monorepo split.
 *
 * `deps.runtimeContext` carries the caller's `{ userId,
 * role }`, resolved from the Auth.js session (`auth()`/`toRuntimeContext()`,
 * `apps/web/src/lib/auth.ts`).
 *
 * ACCESS (ADR-0013): `guardCostRoute` runs first — session required
 * (`401`, unless `AUTH_REQUIRED=false`), per-user + per-IP rate limit (`429`),
 * and a byte-capped body read (`413`). Anonymous callers could otherwise spend
 * the provider key without bound. `{ userId: null, role: null }` therefore only
 * reaches the agent when `AUTH_REQUIRED=false`.
 */
export async function POST(req: Request) {
	const guarded = await guardCostRoute(req, { scope: "chat", maxBodyBytes: MAX_CHAT_BODY_BYTES });
	if (!guarded.ok) return guarded.response;
	const { session } = guarded;

	const parsed = chatRequestSchema.safeParse(guarded.body);
	if (!parsed.success) {
		return Response.json(
			{ error: "Invalid chat request", issues: parsed.error.issues },
			{ status: 400 },
		);
	}

	// Runtime deps injected into the agent. The logger is a console-backed
	// sink that records only the message and any explicitly-passed fields (raw
	// prompts / tool I/O are never forwarded here, honoring the privacy
	// contract; single implementation). Real wall clock (composition root).
	const logger: AgentDeps["logger"] = createConsoleLogger();

	// RAG + audit wiring (adversarial-review fix): when a DB is
	// configured, `db` lets `isRagDatabase` register the `searchDocuments` tool
	// (citations, delimited injection, sticky taint) and `audit`
	// lets the tool-execution audit hook actually persist. Fail-soft
	// A broken/unset `DATABASE_URL` must not break chat, which already
	// works without RAG — fall back to the Phase 1 `db: null` scaffold and log a
	// warning instead of throwing.
	let db: AgentDeps["db"] = null;
	let audit: AgentDeps["audit"];
	if (process.env.DATABASE_URL?.trim()) {
		try {
			db = await getWebDb();
			audit = await createAuditSink({ db, logger, now: () => new Date() });
		} catch (error) {
			logger.warn("Failed to wire RAG/audit for the chat route; continuing without them", {
				error: error instanceof Error ? error.message : String(error),
			});
			db = null;
			audit = undefined;
		}
	}

	const deps: AgentDeps = {
		db,
		logger,
		now: () => new Date(),
		runtimeContext: toRuntimeContext(session),
		audit,
	};

	// Constructing the stream can throw synchronously before any bytes are sent —
	// e.g. `convertToModelMessages` on a malformed (but schema-loose) part, or
	// `resolveModel()` rejecting an invalid provider env. Guard it so those surface
	// as a 500 JSON body instead of an unhandled rejection (symmetric with the 400s
	// above). Raw prompts / tool I/O are never logged (privacy contract).
	try {
		const result = await createChatAgent(deps).stream({
			messages: parsed.data.messages as UIMessage[],
			// Stop button / disconnect: stop the provider call, not just the response.
			abortSignal: req.signal,
		});

		return createUIMessageStreamResponse({
			stream: toUIMessageStream({ stream: result.stream }),
		});
	} catch (error) {
		deps.logger.error("Failed to start chat stream", {
			error: error instanceof Error ? error.message : String(error),
		});
		return Response.json({ error: "Failed to process chat request" }, { status: 500 });
	}
}
