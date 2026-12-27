# 017-repository-structure — Implementation Tasks

- [x] 1. ADR-0014(Proposed)、本 spec、research.md を起票し、`docs/README.md` から辿れるようにする
  _Requirements:_ 1
  _Traces:_ REQ-1
- [x] 2. C0: `docs/ATLAS.md` を追加し、`mise run up` / `down` / `atlas` を実装する(別 PR)
  _Requirements:_ 2
  _Traces:_ REQ-2
- [x] 3. C1: `genai-lab-ts` を `from-genai-to-agentic-ai` の `labs/` に統合する(兄弟リポジトリの PR。判断ゲート: C0 の後)
  _Requirements:_ 3, 6
  _Traces:_ REQ-3, REQ-6
- [x] 4. C2: `secure-dev-roadmap` を `from-genai-to-agentic-ai` の `security/` に統合し、学習区分へ移す(判断ゲート: C1 の結果)
  _Requirements:_ 4, 6
  _Traces:_ REQ-4, REQ-6
- [x] 5. C3: `dependency-policy.md` §9、constitution、cross-repo review の addendum を更新する
  _Requirements:_ 5
  _Traces:_ REQ-5
