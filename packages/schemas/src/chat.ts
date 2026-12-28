import { z } from "zod";
import { MAX_CHAT_MESSAGE_PARTS, MAX_CHAT_MESSAGES, MAX_USER_TEXT_CHARS } from "./request-limits";

/**
 * Part types a client may send back, per role. An allow-list, because
 * `file` / `reasoning-file` / `source-url` parts make the AI SDK fetch a
 * client-chosen URL from the server (SSRF; only literal private addresses are
 * blocked, not DNS results). These are the types the chat UI round-trips:
 * `tool-<name>` for each tool `@vaz/agents` registers, and `dynamic-tool`, which
 * the SDK emits when the model calls a tool that does not exist. A new tool or
 * part type is added here as a reviewed change.
 */
const PART_TYPES_BY_ROLE: Record<"user" | "assistant", ReadonlySet<string>> = {
	user: new Set(["text"]),
	assistant: new Set([
		"text",
		"reasoning",
		"step-start",
		"tool-getCurrentTime",
		"tool-sendEmail",
		"tool-searchDocuments",
		"dynamic-tool",
	]),
};

const messageSchema = z
	.object({
		id: z.string(),
		// Only client-authored roles are accepted. `system` is intentionally
		// excluded: the client never legitimately sends it, and accepting it
		// would let a request inject system-level instructions (a prompt-
		// injection surface once a server-side system prompt exists).
		role: z.enum(["user", "assistant"]),
		parts: z.array(z.looseObject({ type: z.string() })).max(MAX_CHAT_MESSAGE_PARTS),
		metadata: z.unknown().optional(),
	})
	.superRefine((message, ctx) => {
		const allowed = PART_TYPES_BY_ROLE[message.role];
		message.parts.forEach((part, index) => {
			if (allowed.has(part.type)) return;
			ctx.addIssue({
				code: "custom",
				path: ["parts", index, "type"],
				message: `Part type is not accepted for ${message.role} messages`,
			});
		});
		if (message.role !== "user") return;
		let chars = 0;
		for (const [index, part] of message.parts.entries()) {
			if (part.type !== "text") continue;
			if (typeof part.text !== "string") {
				ctx.addIssue({
					code: "custom",
					path: ["parts", index, "text"],
					message: "Text must be a string",
				});
				return;
			}
			chars += part.text.length;
		}
		if (chars > MAX_USER_TEXT_CHARS) {
			ctx.addIssue({
				code: "custom",
				path: ["parts"],
				message: `A user message must not exceed ${MAX_USER_TEXT_CHARS} characters`,
			});
		}
	});

/**
 * Request body schema for `/api/chat`.
 * Validates the UIMessage shape and each part's `type`; the rest of a part is kept
 * loose because the AI SDK's `convertToModelMessages` interprets it.
 */
export const chatRequestSchema = z.object({
	messages: z
		.array(messageSchema)
		.min(1, "messages must not be empty")
		.max(MAX_CHAT_MESSAGES, `messages must not exceed ${MAX_CHAT_MESSAGES}`),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;
