# 013-e2e-chromium-webkit — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (chromium + webkit only) | 1 | `tests/repo/ci-workflows.spec.ts` (config project names) |
| REQ-2 (local pre-push) | 1, 4 | `mise run test:e2e` runs all projects |
| REQ-3 (CI) | 2, 5 | `tests/repo/ci-workflows.spec.ts` (e2e job), CI `e2e` |
| REQ-4 (guard) | 3 | `tests/repo/ci-workflows.spec.ts` |
| REQ-5 (docs) | 4 | `tests/repo/doc-links.spec.ts` |
| NFR-1 | 2 | X-1 guards in `ci-workflows.spec.ts` |
| NFR-2 | 4 | no app source changed |

## Gaps

- Task 5 (webkit green) is observable only in CI; the cloud sandbox cannot download WebKit.
