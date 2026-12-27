# 019-chat-abort-and-limits — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| R1 (abort reaches the model) | 3 | `packages/agents/tests/chat-agent-limits.spec.ts`, `apps/web/tests/chat-route.spec.ts` |
| R2 (part-type allow-list) | 2 | `packages/schemas/tests/chat-parts.spec.ts`, `apps/web/tests/chat-route.spec.ts`, `packages/agents/tests/chat-agent-limits.spec.ts` (tool names, `dynamic-tool` round trip) |
| R3 (output cap) | 4 | `packages/agents/tests/chat-agent-limits.spec.ts` |
| R4 (time cap) | 4 | `packages/agents/tests/chat-agent-limits.spec.ts` (option is set; expiry is the SDK's behaviour) |
| R5 (abort is observable) | 3 | `packages/agents/tests/chat-agent-limits.spec.ts` (log; the span attribute is not asserted) |
