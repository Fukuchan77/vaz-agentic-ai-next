# 018-ci-gate-consolidation — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (pre-push is the api leg only) | 1 | `tests/repo/ci-workflows.spec.ts` (pre-push has no Playwright) |
| REQ-2 (lint in tests.yml) | 2 | `tests/repo/ci-workflows.spec.ts` (`lint` job) |
| REQ-3 (gate covers every job) | 2, 5 | `tests/repo/ci-workflows.spec.ts` (gate needs), CI `tests / gate` |
| REQ-4 (guard) | 3 | `tests/repo/ci-workflows.spec.ts` |
| REQ-5 (docs, constitution 2.5.0) | 4 | `tests/repo/doc-links.spec.ts` |
| NFR-1 | 2 | X-1 guards in `ci-workflows.spec.ts` |
| NFR-2 | 2 | check name changes only |

## Gaps

- The ruleset `protect main` is `enforcement: disabled` with an empty `required_status_checks`; enabling it is a GitHub settings change for the approver (see spec Out of Scope).
- The real local-LLM round-trip (`chat-ollama.spec.ts`) is now run by hand only.
