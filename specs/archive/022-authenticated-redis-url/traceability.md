# 022-authenticated-redis-url — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| R1 (no default) | 2 | `packages/schemas/tests/infra-env.spec.ts` |
| R2 (worker fails fast) | 3 | `apps/worker/tests/start.spec.ts` |
| R3 (DB-only callers) | 2 | `packages/schemas/tests/infra-env.spec.ts`, `apps/web/tests/db.spec.ts`, `packages/rag/tests/ingest-cli.spec.ts` |
| R4 (dev env) | 4 | none; checked by hand |
