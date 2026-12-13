# 015-dependency-cooldown-policy — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| REQ-1 (表) | 1, 2 | `tests/repo/doc-links.spec.ts` |
| REQ-2 (secure-dev 3 日) | 3 | 兄弟 PR `secure-dev-roadmap` #31(`uv lock` の再解決) |
| REQ-3 (sandbox 24h) | 4 | 兄弟 PR `pydantic-ai-sandbox` #73(`uv lock --check`) |
| REQ-4 (据え置き) | 1 | 変更なし(`tests/repo/dependabot.spec.ts` が hub の `default-days: 1` を固定済み) |
| REQ-5 (例外) | 1, 2 | `tests/repo/doc-links.spec.ts` |
| REQ-6 (§9.4) | 1 | `tests/repo/doc-links.spec.ts` |
| NFR-1 | 1, 2 | 文書のみの差分 |
| NFR-2 | 3, 4 | 兄弟リポジトリの PR |

## Gaps

- Task 5 はマージ時点でしか確認できない。
- `pydantic-ai-sandbox` の `patterns/*` には `exclude-newer` がない(Dependabot の cooldown だけで覆う)。
