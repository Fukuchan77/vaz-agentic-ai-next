# 020-job-progress-and-approval-ui — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| R1 (status) | 1 | `apps/worker/tests/job-status.spec.ts` |
| R2 (failure notice) | 1 | `apps/worker/tests/job-status.spec.ts` |
| R3 (history) | 2 | `apps/web/tests/jobs-stream-route.spec.ts`, `packages/schemas/tests/jobs.spec.ts` |
| R4 (reconnect) | 3 | `apps/web/tests/useJobStream.spec.ts` |
| R5 (read API) | 2 | `apps/web/tests/jobs-read-routes.spec.ts` |
| R6 (screens) | 3, 4 | `apps/web/tests/ApprovalPanel.spec.tsx`, `apps/web/tests/Jobs.spec.tsx` |
| R7 (anonymous mode) | 2 | `apps/web/tests/jobs.spec.ts` |

## Gaps

- 2026-12-27 に Postgres、Redis、Inngest(dev server)、worker、本番ビルドの web、偽の LLM サーバーをつないで手元で通した。投入、承認待ち、再読み込み後の進捗、承認、完了、一覧、拒否から失敗までを確認した。承認待ちは方針を一時的に `true` にして出した。この通し確認は CI には無い(単体テストは偽物を使う)。
- 拒否したステップは Inngest の再試行を使い切ってから `failed` になる(手元で約 2 分半)。その間、ジョブは実行中と表示される。
