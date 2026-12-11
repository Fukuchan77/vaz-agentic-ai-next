# 016-security-review-remediation — Implementation Tasks

- [x] 1. レビューと脅威モデルを `.sdd/` に置き、spec・ADR-0013 を書く(本 PR)
  _Requirements:_ 全件
  _Traces:_ REQ-1〜REQ-12
- [x] 2. 入力上限の定数とスキーマ(`@vaz/schemas`)、env スキーマ(`AUTH_REQUIRED`、レート上限、`TRUSTED_PROXY_HOPS`)
  _Requirements:_ 1, 2, 3
  _Traces:_ REQ-1, REQ-2, REQ-3
- [x] 3. `apps/web/src/lib/access-guard.ts`(セッション・レート制限・本文サイズ)と `/api/chat`・`/api/jobs` への適用
  _Requirements:_ 1, 2, 3
  _Traces:_ REQ-1, REQ-2, REQ-3
- [x] 4. `dispatch` のトークン予算
  _Requirements:_ 4
  _Traces:_ REQ-4
- [x] 5. Auth.js `handlers` のマウント、E2E の `AUTH_REQUIRED=false`
  _Requirements:_ 1, 5
  _Traces:_ REQ-1, REQ-5
- [x] 6. H1・H4・H5
  _Requirements:_ 6, 7, 8
  _Traces:_ REQ-6, REQ-7, REQ-8
- [ ] 7. compose の公開範囲と必須シークレット、`.env.example`・README、`tests/repo/` のガード
  _Requirements:_ 9
  _Traces:_ REQ-9
- [ ] 8. `services/agent` の認証・上限・`/parse` の threadpool、TS 呼び出し側のヘッダ、OpenAPI 再生成
  _Requirements:_ 10, 11, 12
  _Traces:_ REQ-10, REQ-11, REQ-12
- [ ] 9. OWASP 2 文書・`reviewed-decisions.md`・本 spec の更新
  _Requirements:_ 全件
  _Traces:_ REQ-1〜REQ-12
