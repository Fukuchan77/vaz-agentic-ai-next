# 015-dependency-cooldown-policy

## Project Description

6 リポジトリの依存クールダウンを 1 つの表(`docs/dependency-policy.md` §9.5)にそろえ、`secure-dev-roadmap` を 7 日から 3 日へ短縮し、`pydantic-ai-sandbox` の Python 側に 24 時間を新規に導入する。判断の理由は [ADR-0012](../../../docs/adr/0012-dependency-cooldown-matrix.md)。

## Requirements

- **R1 (表)**: `docs/dependency-policy.md` §9.5 は、6 リポジトリの pnpm `minimumReleaseAge`、uv `exclude-newer`、Dependabot `cooldown` を 1 つの表で示す。ハブが正本で、他リポジトリは自分の行を参照する。
- **R2 (secure-dev-roadmap)**: pnpm 4320 分、uv `3 days`、Dependabot `default-days: 3` の 3 点を同時に動かす。1 つでも違うと、Dependabot が pnpm / uv の拒否する版の PR を作る。
- **R3 (pydantic-ai-sandbox)**: Dependabot の pip と github-actions に `default-days: 1`、ルートの `pyproject.toml` に `exclude-newer = "1 day"` を入れる。`patterns/*` の `uv.lock` は今回は触らない。
- **R4 (据え置き)**: ハブ・`next-agentic-stack`・`from-genai-to-agentic-ai`・`genai-lab-ts` は 24 時間のまま。ハブの §5 の「`minimumReleaseAge` を下げない」原則を維持する。
- **R5 (例外)**: セキュリティ修正の例外は、Dependabot の security updates(cooldown の対象外)と、pnpm の `minimumReleaseAgeExclude` / uv の `exclude-newer-package` を「対象パッケージ限定・期限つき・理由のコメントつき」で使う方法に統一する。
- **R6 (§9.4)**: §9.4 の「`secure-dev-roadmap` は 7 日クールダウン」を 3 日に直す。

## Non-Functional Requirements

- **NFR-1**: ハブのアプリ・CI・hook の設定は変更しない(文書のみ)。
- **NFR-2**: 兄弟リポジトリの変更は各リポジトリの PR で行い、本 PR はそれを参照するだけにする。

## Verification

- `tests/repo/doc-links.spec.ts`(新しい ADR と spec へのリンクが辿れること)。
- 兄弟 PR: `secure-dev-roadmap` #31、`pydantic-ai-sandbox` #73。
- Out of Scope / Future Work: `pydantic-ai-sandbox` の `patterns/*`(10 個の lockfile)への `exclude-newer`。ハブの本番区分を 3 日へ延ばす案(短縮の趣旨に合わないため採らなかった。ADR-0012)。
