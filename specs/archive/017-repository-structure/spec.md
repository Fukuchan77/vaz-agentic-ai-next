# 017-repository-structure

## Project Description

6 リポジトリが大きくなり、全体に追いつきにくい。submodule 案と monorepo 案を比較した結果([research.md](./research.md)、[ADR-0014](../../../docs/adr/0014-repository-structure.md))、
submodule も全面 monorepo も採らず、**入口を 1 本にしたうえで、学習リポを `from-genai-to-agentic-ai` に集める段階統合**を進める。
本 spec は段階(C0〜C3)ごとの要件を持ち、段ごとに別の PR で実装する。この spec 自体の PR は C0 以降のコードを含まない。

## Requirements

- **R1 (判断の記録)**: ADR-0014 が、採らなかった案(submodule、全面 monorepo)と採った案、再検討条件を残す。比較の根拠は [research.md](./research.md) に残す。
- **R2 (C0 入口)**: ハブの `docs/ATLAS.md` は、6 リポジトリの役割・区分・現状・直近の変更・主要文書へのリンクを 1 ページで示す。`mise run up` は、ローカルの一括起動(compose、`db:migrate`、dev server)を 1 コマンドにし、`mise run atlas` は 6 リポジトリの open PR・直近 30 日の merge 数を出す。構成は変えない。週次の自動更新(GitHub Actions)は、CI の必須チェックを増やさないため C0 には含めない。
- **R3 (C1 lab 統合)**: `genai-lab-ts` を、履歴を保持して `from-genai-to-agentic-ai` の `labs/` に統合する。版・クールダウン・ツールのピンは学習区分のまま変えない。`.gitleaksignore` を作り直し、squash は使わない。
- **R4 (C2 secure-dev 統合)**: `secure-dev-roadmap` を `from-genai-to-agentic-ai` の `security/` に統合し、本番区分から学習区分へ移す。3 日クールダウン(pnpm 4320 分・uv `3 days`・Dependabot 3 日)・zizmor・DAST は別ルートと path filter で維持する。
- **R5 (C3 文書)**: `docs/dependency-policy.md` §9.1 / §9.4 / §9.5、constitution、`docs/cross-repo-adoption-review.md` の addendum(追記のみ。§1〜§6 は変えない)を実態に合わせる。
- **R6 (独立の維持)**: ハブ、`next-agentic-stack`、`pydantic-ai-sandbox` は独立のまま。検証区分の失敗はハブの `gate` に入れない。

## Non-Functional Requirements

- **NFR-1**: 統合は履歴を保持する。`.gitleaksignore` の指紋はコミットとパスを含むため、squash / rebase は使わず、merge commit で取り込む。
- **NFR-2**: 兄弟リポジトリの変更は各リポジトリの PR で行い、ハブの PR はそれを参照するだけにする(他リポジトリのパスはコードスパン)。
- **NFR-3**: 各段は、その段だけで CI が緑になり、前の段に戻せる。
- **NFR-4**: ADR と spec の散文は日本語、PR の題名と本文は英語。

## Verification

- 本 spec の PR: `tests/repo/doc-links.spec.ts`(ADR・spec・research へのリンクが辿れること)。
- C0 以降は、各段の PR で `tasks.md` と `traceability.md` を更新する。
- Out of Scope / Future Work: 全面 monorepo、submodule、`next-agentic-stack` と `pydantic-ai-sandbox` の統合(いずれも ADR-0014 で不採用または保留)。
