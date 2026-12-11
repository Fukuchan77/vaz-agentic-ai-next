# 016-security-review-remediation — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (認証必須) | 3, 5 | `apps/web/tests/chat-route.spec.ts`、`jobs-route.spec.ts`、`access-guard.spec.ts`(実装 PR で追加) |
| REQ-2 (レート制限) | 2, 3 | `apps/web/tests/access-guard.spec.ts`(実装 PR で追加) |
| REQ-3 (入力上限) | 2, 3 | `packages/schemas/tests/`、各 route テスト(実装 PR で追加) |
| REQ-4 (ジョブ予算) | 4 | `packages/agents/tests/supervisor.spec.ts`(実装 PR で追加) |
| REQ-5 (handlers) | 5 | `apps/web/tests/auth-route.spec.ts`(実装 PR で追加) |
| REQ-6 (H1) | 6 | `packages/agents/tests/chat-agent.spec.ts` |
| REQ-7 (H4) | 6 | `apps/worker/tests/` |
| REQ-8 (H5) | 6 | `apps/web/tests/jobs-stream-route.spec.ts` |
| REQ-9 (compose) | 7 | `tests/repo/compose-exposure.spec.ts`(実装 PR で追加) |
| REQ-10 (eval 認証) | 8 | `services/agent/tests/test_auth.py`(実装 PR で追加) |
| REQ-11 (EvalRequest 上限) | 8 | `services/agent/tests/test_eval.py` |
| REQ-12 (/parse) | 8 | `services/agent/tests/test_parse.py` |
| NFR-1〜3 | 3, 6 | 既存の approvals・privacy・env 系テスト |

## Gaps

- 実装 PR が入るまで、各行のテストは未追加。実装 PR で `tasks.md` のチェックと本表を更新する。
