# 013-e2e-chromium-webkit — Implementation Tasks

- [x] 1. `playwright.config.ts` の firefox project を webkit に置き換える
  _Requirements:_ 1, 2
  _Traces:_ REQ-1, REQ-2
- [x] 2. `tests.yml` の `e2e` ジョブを chromium + webkit にする
  _Requirements:_ 3
  _Traces:_ REQ-3, NFR-1
- [x] 3. `tests/repo/ci-workflows.spec.ts` に退行ガードを追加する
  _Requirements:_ 4
  _Traces:_ REQ-4
- [x] 4. README・pre-push のコメント・本 spec を更新する
  _Requirements:_ 2, 5
  _Traces:_ REQ-2, REQ-5
- [ ] 5. CI の `e2e` ジョブで webkit の緑を確認する(PR の結果)
  _Requirements:_ 3
  _Traces:_ REQ-3
