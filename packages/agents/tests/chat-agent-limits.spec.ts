import { chatRequestSchema } from "@vaz/schemas/chat";
import type { AgentDeps } from "@vaz/schemas/deps";
import { CHAT_TIMEOUT_MS, MAX_CHAT_OUTPUT_TOKENS } from "@vaz/schemas/request-limits";
import { readUIMessageStream, simulateReadableStream, toUIMessageStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { buildChatTools, buildStreamTextOptions, createChatAgent } from "../src/chat-agent";

/** Abort propagation, per-request cost limits and the history round trip. */

const USAGE = {
	inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
	outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const FINISH = {
	type: "finish" as const,
	finishReason: { unified: "stop" as const, raw: undefined },
	usage: USAGE,
};

function makeDeps(info = vi.fn()): AgentDeps {
	return {
		db: null,
		logger: { debug() {}, info, warn() {}, error() {} },
		now: () => new Date("2026-01-02T03:04:05Z"),
	};
}

const messages: UIMessage[] = [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }];

test("aborting the caller's signal aborts the model call and is logged without content", async () => {
	const info = vi.fn();
	let modelSignal: AbortSignal | undefined;
	const model = new MockLanguageModelV4({
		doStream: async ({ abortSignal }) => {
			modelSignal = abortSignal;
			return {
				stream: new ReadableStream({
					start(controller) {
						controller.enqueue({ type: "text-start", id: "t1" });
						abortSignal?.addEventListener("abort", () => controller.error(abortSignal.reason));
					},
				}),
			};
		},
	});
	const controller = new AbortController();
	const result = await createChatAgent(makeDeps(info), { model }).stream({
		messages,
		abortSignal: controller.signal,
	});

	const types: string[] = [];
	for await (const part of result.stream) {
		types.push(part.type);
		if (part.type === "text-start") controller.abort();
	}

	expect(modelSignal?.aborted).toBe(true);
	expect(types).toContain("abort");
	expect(info).toHaveBeenCalledWith("chat run aborted", {
		agentName: "chat-agent",
		completedSteps: 0,
	});
});

test("caps output tokens per step and the total run time", async () => {
	const model = new MockLanguageModelV4({
		doStream: [{ stream: simulateReadableStream({ chunks: [FINISH] }) }],
	});
	const deps = makeDeps();

	const result = await createChatAgent(deps, { model }).stream({ messages });
	await result.consumeStream();

	expect(model.doStreamCalls[0]?.maxOutputTokens).toBe(MAX_CHAT_OUTPUT_TOKENS);
	const options = buildStreamTextOptions(deps, { model }, buildChatTools(deps), []);
	expect(options.timeout).toEqual({ totalMs: CHAT_TIMEOUT_MS });
});

test("every registered tool's part type is accepted when the history comes back", () => {
	const deps = makeDeps();
	const retrieval = { searchDocuments: {} } as never;

	for (const name of Object.keys(buildChatTools(deps, { retrieval }))) {
		const parsed = chatRequestSchema.safeParse({
			messages: [{ id: "a1", role: "assistant", parts: [{ type: `tool-${name}` }] }],
		});
		expect(parsed.success, name).toBe(true);
	}
});

test("a call to a tool that does not exist does not poison the next request", async () => {
	const model = new MockLanguageModelV4({
		doStream: [
			{
				stream: simulateReadableStream({
					chunks: [{ type: "tool-call", toolCallId: "c1", toolName: "nope", input: "{}" }, FINISH],
				}),
			},
			{ stream: simulateReadableStream({ chunks: [FINISH] }) },
		],
	});
	const result = await createChatAgent(makeDeps(), { model }).stream({ messages });

	let reply: UIMessage | undefined;
	for await (const message of readUIMessageStream({
		stream: toUIMessageStream({ stream: result.stream }),
		onError: () => {},
	})) {
		reply = message;
	}

	expect(reply?.parts.map((part) => part.type)).toContain("dynamic-tool");
	const next = chatRequestSchema.safeParse({ messages: [...messages, reply] });
	expect(next.success).toBe(true);
});
