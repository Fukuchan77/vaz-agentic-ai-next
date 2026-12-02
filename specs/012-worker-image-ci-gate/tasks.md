# 012-worker-image-ci-gate — Implementation Tasks

- [x] 1. `scripts/verify-worker-image.sh` を追加する(ビルド、全モジュールの import、件数の照合)
  _Requirements:_ 1.1, 1.2, 1.3, 3, 4
  _Traces:_ REQ-101, REQ-102, REQ-103, REQ-3, REQ-4
- [x] 2. `tests.yml` に `worker-image` ジョブを追加し、`gate` の `needs` と判定に加える
  _Requirements:_ 1.1, 1.2, 2
  _Traces:_ REQ-101, REQ-102, REQ-2, NFR-1, NFR-2, NFR-3
- [x] 3. `mise.toml` に `worker:image` タスクを追加する
  _Requirements:_ 4
  _Traces:_ REQ-4
- [x] 4. `tests/repo/ci-workflows.spec.ts` に退行ガードを追加する
  _Requirements:_ 5
  _Traces:_ REQ-5
- [x] 5. README の CI 節と本 spec を更新する
  _Requirements:_ 6
  _Traces:_ REQ-6
- [ ] 6. CI の `worker-image` ジョブで実イメージの緑を確認する(PR の結果、クラウドには Docker がない)
  _Requirements:_ 1.1, 1.2
  _Traces:_ REQ-101, REQ-102
