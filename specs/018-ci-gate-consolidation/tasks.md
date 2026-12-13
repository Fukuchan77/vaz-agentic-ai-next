# 018-ci-gate-consolidation — Implementation Tasks

- [x] 1. `.githooks/pre-push` から Playwright と Ollama 検出を外す
  _Requirements:_ 1
  _Traces:_ REQ-1
- [x] 2. lint ジョブを `tests.yml` へ移し、`lint.yml` を削除し、`gate` の `needs` と検査に加える
  _Requirements:_ 2, 3
  _Traces:_ REQ-2, REQ-3, NFR-1, NFR-2
- [x] 3. `tests/repo/ci-workflows.spec.ts` に退行ガードを追加する
  _Requirements:_ 4
  _Traces:_ REQ-4
- [x] 4. README(英・日)、`AGENTS.md`、憲章 2.5.0 を更新する
  _Requirements:_ 5
  _Traces:_ REQ-5
- [ ] 5. PR の `tests / gate` が緑であることを確認する
  _Requirements:_ 2, 3
  _Traces:_ REQ-3
