import { chatRequestSchema } from "@vaz/schemas/chat";

/**
 * Part-type allow-list: a `file` / `source-url` / `reasoning-file` part makes
 * the AI SDK fetch a client-chosen URL from the server, so only the types the
 * chat UI actually round-trips are accepted, per role.
 */
const parse = (role: "user" | "assistant", type: string) =>
	chatRequestSchema.safeParse({
		messages: [{ id: "m1", role, parts: [{ type, url: "https://example.com/x.png" }] }],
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
