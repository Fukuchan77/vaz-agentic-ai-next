import { chatRequestSchema } from "@vaz/schemas/chat";
import { MAX_USER_TEXT_CHARS } from "@vaz/schemas/request-limits";

/**
 * Part-type allow-list: a `file` / `source-url` / `reasoning-file` part makes
 * the AI SDK fetch a client-chosen URL from the server, so only the types the
 * chat UI actually round-trips are accepted, per role.
 */
const parse = (role: "user" | "assistant", type: string) =>
	chatRequestSchema.safeParse({
		messages: [{ id: "m1", role, parts: [{ type, text: "hi", url: "https://example.com/x.png" }] }],
	});

describe("chatRequestSchema part-type allow-list", () => {
	test.each([
		["user", "text"],
		["assistant", "text"],
		["assistant", "reasoning"],
		["assistant", "step-start"],
		["assistant", "tool-getCurrentTime"],
		["assistant", "tool-sendEmail"],
		["assistant", "tool-searchDocuments"],
		["assistant", "dynamic-tool"],
	] as const)("accepts %s %s", (role, type) => {
		expect(parse(role, type).success).toBe(true);
	});

	test.each([
		["user", "file"],
		["user", "source-url"],
		["user", "reasoning-file"],
		["user", "tool-sendEmail"],
		["user", "data-anything"],
		["assistant", "file"],
		["assistant", "source-url"],
		["assistant", "reasoning-file"],
		["assistant", "tool-unknown"],
	] as const)("rejects %s %s", (role, type) => {
		expect(parse(role, type).success).toBe(false);
	});
});

describe("chatRequestSchema user text cap", () => {
	const parseParts = (role: "user" | "assistant", texts: unknown[]) =>
		chatRequestSchema.safeParse({
			messages: [{ id: "m1", role, parts: texts.map((text) => ({ type: "text", text })) }],
		});

	test("accepts a user message at the cap", () => {
		expect(parseParts("user", ["a".repeat(MAX_USER_TEXT_CHARS)]).success).toBe(true);
	});

	test("counts all text parts of one user message", () => {
		const half = "a".repeat(MAX_USER_TEXT_CHARS / 2);
		expect(parseParts("user", [half, `${half}a`]).success).toBe(false);
	});

	test("rejects a non-string user text", () => {
		expect(parseParts("user", [["a"]]).success).toBe(false);
	});

	test("does not count assistant text", () => {
		expect(parseParts("assistant", ["a".repeat(MAX_USER_TEXT_CHARS + 1)]).success).toBe(true);
	});
});
