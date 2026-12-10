# 016-security-review-remediation — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (認証必須) | 3, 5 | `apps/web/tests/chat-route.spec.ts`、`jobs-route.spec.ts`、`access-guard.spec.ts` |
| REQ-2 (レート制限) | 2, 3 | `apps/web/tests/access-guard.spec.ts`、`rate-limit.spec.ts` |
| REQ-3 (入力上限) | 2, 3 | `packages/schemas/tests/request-limits.spec.ts`、各 route テスト |
| REQ-4 (ジョブ予算) | 4 | `packages/agents/tests/supervisor.spec.ts`(`tokenBudget`) |
| REQ-5 (handlers) | 5 | `apps/web/tests/auth-route.spec.ts` |
| REQ-6 (H1) | 6 | `packages/agents/tests/chat-agent.spec.ts` |
| REQ-7 (H4) | 6 | `apps/worker/tests/main.spec.ts` |
| REQ-8 (H5) | 6 | `apps/web/tests/jobs-stream-route.spec.ts` |
| REQ-9 (compose) | 7 | `tests/repo/compose-exposure.spec.ts` |
| REQ-10 (eval 認証) | 8 | `services/agent/tests/test_auth_and_limits.py`、`packages/schemas/tests/agent-service-env.spec.ts`、`packages/rag/tests/via-parser.spec.ts` |
| REQ-11 (EvalRequest 上限) | 8 | `services/agent/tests/test_auth_and_limits.py`、`packages/schemas/tests/contract-drift.spec.ts` |
| REQ-12 (/parse) | 8 | `services/agent/tests/test_auth_and_limits.py` |
| NFR-1〜3 | 3, 6 | 既存の approvals・privacy・env 系テスト |

## Gaps

- compose の実起動(`docker compose config` / `up`)はクラウドの sandbox に docker がないため未確認。`tests/repo/compose-exposure.spec.ts` は YAML の静的検査のみ。
- REQ-5 は配線のみ。IdP のテナントがないため、サインイン往復は検証していない(ADR-0013 の再検討条件)。
