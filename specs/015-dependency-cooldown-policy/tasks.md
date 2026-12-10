# 015-dependency-cooldown-policy — Implementation Tasks

- [x] 1. `docs/dependency-policy.md` に §9.5 のクールダウン表を追加し、§9.4 の 7 日の記述を 3 日に直す
  _Requirements:_ 1, 4, 5, 6
  _Traces:_ REQ-1, REQ-4, REQ-5, REQ-6
- [x] 2. ADR-0012 を追加し、`docs/README.md` から辿れるようにする
  _Requirements:_ 1, 5
  _Traces:_ REQ-1, REQ-5
- [x] 3. `secure-dev-roadmap` を 3 日にする(兄弟 PR #31)
  _Requirements:_ 2
  _Traces:_ REQ-2
- [x] 4. `pydantic-ai-sandbox` に 24 時間を導入する(兄弟 PR #73)
  _Requirements:_ 3
  _Traces:_ REQ-3
- [ ] 5. CI の結果を確認し、兄弟 PR と同時期にマージする
  _Requirements:_ 1
  _Traces:_ REQ-1
