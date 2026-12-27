# 017-repository-structure — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (判断の記録) | 1 | `tests/repo/doc-links.spec.ts` |
| REQ-2 (C0 入口) | 2 | `tests/repo/doc-links.spec.ts`(ATLAS のリンク)。`mise run up` / `atlas` は手元で実行して確認 |
| REQ-3 (C1 lab 統合) | 3 | `from-genai-to-agentic-ai` PR #121(spec `007-genai-lab-import`)。そのリポジトリの CI(`lab-ci.yml`)と root の repo ガード |
| REQ-4 (C2 secure-dev 統合) | 4 | `from-genai-to-agentic-ai` PR #132(spec `008-secure-dev-import`)。そのリポジトリの CI(`security-ci.yml`、`security-sca.yml`、CodeQL)と root の repo ガード |
| REQ-5 (C3 文書) | 5 | `tests/repo/doc-links.spec.ts`(リンク)。constitution には兄弟リポジトリの記述が無く、変更不要 |
| REQ-6 (独立の維持) | 3, 4 | 変更なし(ハブの `gate` に検証区分のジョブを足さない) |
| NFR-1〜NFR-4 | 1〜5 | 各段の PR で確認 |

## Gaps

- 段階 C1〜C3 は 2026-12-13 に完了した。各段は別 PR で、判断ゲートは承認者の指示で通過した。
- Dependabot `gitsubmodule` の cooldown 対応は未確認(submodule を採らないため、再検討条件の確認時に調べる)。
