/**
 * Request-size ceilings for the public cost-bearing routes
 * (CWE-770). A reviewed, committed constant — never an env toggle — like
 * `MAX_PLAN_STEPS` (`./workflows.ts`).
 *
 * `chatRequestSchema`'s `messages` carry the whole client-held history and the
 * AI SDK sends it on every turn, so the cap is generous; the byte ceiling is the
 * one that actually bounds the prompt a single request can push into the model
 * before `CHAT_TOKEN_BUDGET` (which is only evaluated after each step) can act.
 */
export const MAX_CHAT_MESSAGES = 100;
export const MAX_CHAT_MESSAGE_PARTS = 50;
/**
 * Characters (UTF-16 code units, as `maxLength` counts them) in one user message,
 * summed over its text parts. Assistant text is model output, capped per step by
 * `MAX_CHAT_OUTPUT_TOKENS`, and is not counted.
 */
export const MAX_USER_TEXT_CHARS = 8000;
export const MAX_CHAT_BODY_BYTES = 512 * 1024;
/** Output cap for one model step of a chat turn (a turn runs at most 5 steps). */
export const MAX_CHAT_OUTPUT_TOKENS = 2048;
/** Wall-clock cap for a whole chat turn, all steps and tools included. */
export const CHAT_TIMEOUT_MS = 120_000;
export const MAX_JOB_BODY_BYTES = 256 * 1024;
