# 017-repository-structure — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (判断の記録) | 1 | `tests/repo/doc-links.spec.ts` |
| REQ-2 (C0 入口) | 2 | `tests/repo/doc-links.spec.ts`(ATLAS のリンク)。`mise run up` / `atlas` は手元で実行して確認 |
| REQ-3 (C1 lab 統合) | 3 | 未実装(兄弟リポジトリの PR) |
| REQ-4 (C2 secure-dev 統合) | 4 | 未実装(兄弟リポジトリの PR) |
| REQ-5 (C3 文書) | 5 | 未実装 |
| REQ-6 (独立の維持) | 3, 4 | 変更なし(ハブの `gate` に検証区分のジョブを足さない) |
| NFR-1〜NFR-4 | 1〜5 | 各段の PR で確認 |

## Gaps

- 段階 C1〜C3 は ADR-0014 のマージ後に着手する。各段に判断ゲートがある。
- Dependabot `gitsubmodule` の cooldown 対応は未確認(submodule を採らないため、再検討条件の確認時に調べる)。
