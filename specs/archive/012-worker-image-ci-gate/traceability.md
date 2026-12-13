# 012-worker-image-ci-gate — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-101 (build) | 1, 2, 6 | `tests/repo/ci-workflows.spec.ts` (job + script), CI `worker-image` |
| REQ-102 (load all modules) | 1, 2, 6 | script's `all-loaded N` check, CI `worker-image` |
| REQ-103 (no live infra) | 1 | out of scope, recorded in spec.md |
| REQ-2 (gate) | 2 | `tests/repo/ci-workflows.spec.ts` (gate needs + result) |
| REQ-3 (anti-false-green) | 1 | `tests/repo/ci-workflows.spec.ts` (script asserts count) |
| REQ-4 (local run) | 1, 3 | `mise run worker:image` |
| REQ-5 (guard) | 4 | `tests/repo/ci-workflows.spec.ts` |
| REQ-6 (docs) | 5 | `tests/repo/doc-links.spec.ts` |
| NFR-1 | 2 | independent job, no host toolchain |
| NFR-2 | 2 | spec 011 R2.4 guard in `ci-workflows.spec.ts` |
| NFR-3 | 2 | X-1 guards in `ci-workflows.spec.ts` |

## Gaps

- Task 6 (real image green) is observable only in CI; the cloud sandbox has no Docker daemon.
