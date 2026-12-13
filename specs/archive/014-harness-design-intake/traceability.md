# 014-harness-design-intake — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (差分レビュー) | 1 | `tests/repo/doc-links.spec.ts` (リンク到達性) |
| REQ-2 (ADR) | 2, 5 | `tests/repo/doc-links.spec.ts` |
| REQ-3 (登録) | 3 | `tests/repo/doc-links.spec.ts` |
| REQ-4 (取り込み手順) | 4, 5 | 取り込み PR ごとに `mise run check` |
| NFR-1 | 1–3 | 文書のみの差分 |
| NFR-2 | 5 | 取り込み PR での一次情報の再検証 |

## Gaps

- Task 4 は別リポジトリの PR で、本 PR の範囲外。
- Task 5 は spec 015 の検証結果が出るまで着手できない。
