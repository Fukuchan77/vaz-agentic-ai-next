/**
 * Request-size ceilings for the public cost-bearing routes (spec 016 R3,
 * CWE-770). A reviewed, committed constant — never an env toggle — like
 * `MAX_PLAN_STEPS` (`./workflows.ts`).
 *
 * `chatRequestSchema`'s `messages` carry the whole client-held history and the
 * AI SDK sends it on every turn, so the cap is generous; the byte ceiling is the
 * one that actually bounds the prompt a single request can push into the model
 * before `CHAT_TOKEN_BUDGET` (which is only evaluated after each step) can act.
 */
export const MAX_CHAT_MESSAGES = 100;
export const MAX_CHAT_MESSAGE_PARTS = 50;
export const MAX_CHAT_BODY_BYTES = 512 * 1024;
export const MAX_JOB_BODY_BYTES = 256 * 1024;
