import { chatRequestSchema } from "../src/chat";
import { MAX_CHAT_MESSAGE_PARTS, MAX_CHAT_MESSAGES } from "../src/request-limits";
import {
	MAX_GOAL_CHARS,
	MAX_INSTRUCTIONS_CHARS,
	MAX_QUERY_CHARS,
	MAX_STEP_CITATIONS,
	supervisorPlanSchema,
} from "../src/workflows";

/** Per-field caps on the public cost-bearing request bodies. */

const STEP_ID = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const plan = (task: unknown, goal = "g") => ({ goal, steps: [{ stepId: STEP_ID, task }] });
const msg = { id: "m", role: "user" as const, parts: [{ type: "text", text: "a" }] };

describe("supervisorPlanSchema caps", () => {
	test("accepts values at the cap and rejects one past it", () => {
		const ok = (p: unknown) => supervisorPlanSchema.safeParse(p).success;
		expect(ok(plan({ kind: "rag-research", query: "q" }, "x".repeat(MAX_GOAL_CHARS)))).toBe(true);
		expect(ok(plan({ kind: "rag-research", query: "q" }, "x".repeat(MAX_GOAL_CHARS + 1)))).toBe(
			false,
		);
		expect(ok(plan({ kind: "rag-research", query: "x".repeat(MAX_QUERY_CHARS + 1) }))).toBe(false);
		expect(
			ok(plan({ kind: "document-generation", instructions: "x".repeat(MAX_INSTRUCTIONS_CHARS) })),
		).toBe(true);
		expect(
			ok(
				plan({ kind: "document-generation", instructions: "x".repeat(MAX_INSTRUCTIONS_CHARS + 1) }),
			),
		).toBe(false);
		expect(ok(plan({ kind: "data-processing", operation: "x".repeat(201), input: 1 }))).toBe(false);
	});

	test("caps the number of citations handed to a document step", () => {
		const citation = {
			documentId: "11111111-1111-4111-8111-111111111111",
			source: "a.md",
			chunkId: "22222222-2222-4222-8222-222222222222",
		};
		const task = (n: number) => ({
			kind: "document-generation",
			instructions: "i",
			citations: Array.from({ length: n }, () => citation),
		});
		expect(supervisorPlanSchema.safeParse(plan(task(MAX_STEP_CITATIONS))).success).toBe(true);
		expect(supervisorPlanSchema.safeParse(plan(task(MAX_STEP_CITATIONS + 1))).success).toBe(false);
	});
});

describe("chatRequestSchema caps", () => {
	test("bounds the number of messages and parts per message", () => {
		const n = (count: number) => ({ messages: Array.from({ length: count }, () => msg) });
		expect(chatRequestSchema.safeParse(n(MAX_CHAT_MESSAGES)).success).toBe(true);
		expect(chatRequestSchema.safeParse(n(MAX_CHAT_MESSAGES + 1)).success).toBe(false);
		const parts = (count: number) => ({
			messages: [
				{ ...msg, parts: Array.from({ length: count }, () => ({ type: "text", text: "a" })) },
			],
		});
		expect(chatRequestSchema.safeParse(parts(MAX_CHAT_MESSAGE_PARTS)).success).toBe(true);
		expect(chatRequestSchema.safeParse(parts(MAX_CHAT_MESSAGE_PARTS + 1)).success).toBe(false);
	});
});
