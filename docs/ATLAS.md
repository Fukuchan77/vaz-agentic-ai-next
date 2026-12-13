# Atlas — 4 リポジトリの入口

4 リポジトリ全体を 1 ページで見渡すための入口([ADR-0014](./adr/0014-repository-structure.md)、spec [`017`](../specs/017-repository-structure/spec.md) R2)。2026-12-13 に 6 → 4 にした(C1〜C3)。
役割・区分・入口のような**変わりにくい事実**だけをここに書く。**古くなる数字**(open PR、直近の merge 数)は書かず、`mise run atlas` で取る。
版・クールダウン・CI の統一表は [`dependency-policy.md`](./dependency-policy.md) §9 が正本で、ここでは繰り返さない。

最終確認: 2026-12-13(C3 の後)。他リポジトリのパスはコードスパンで書く(`tests/repo/doc-links.spec.ts` が辿れないため)。

## 4 リポジトリの早見表

| リポジトリ | 区分(§9.1) | 役割 | 技術 | 入口(そのリポジトリ内) |
|---|---|---|---|---|
| [`vaz-agentic-ai-next`](https://github.com/Fukuchan77/vaz-agentic-ai-next)(ハブ、このリポジトリ) | 本番 | Web UI、チャット、耐久ジョブ、承認、RAG、FastAPI レーン。他のリポジトリの成果の取り込み先 | Next.js 16 / AI SDK 7 / pnpm monorepo、`services/api`(Python 3.14) | [`AGENTS.md`](../AGENTS.md)、[`docs/README.md`](./README.md) |
| [`from-genai-to-agentic-ai`](https://github.com/Fukuchan77/from-genai-to-agentic-ai) | 学習 | 初心者から本番までの学習カリキュラムと、それを支える `@platform/*` パッケージ | pnpm workspace(`apps/web`、`packages/ai-core`、`packages/eval-suite`) | `specs/curriculum`、`docs/README.md` |
| [`next-agentic-stack`](https://github.com/Fukuchan77/next-agentic-stack) | 検証 | 先行版(Next canary、TS 7.2-dev、Node 27 alpha)の検証。結果はハブへ §8 の手順で渡す | 単一の Next アプリ | `docs/beta-lane/`、`specs/001-hub-beta-lane` |
| [`pydantic-ai-sandbox`](https://github.com/Fukuchan77/pydantic-ai-sandbox) | 検証 | Pydantic AI のパターン集と、先行版 Python(3.15 beta など)の検証 | Python(uv)、`patterns/*` に独立した lockfile 10 本 | `patterns/README.md`、`docs/README.md` |

## 目的から探す

| 知りたいこと | 見る場所 |
|---|---|
| 版・CI・クールダウンの方針 | ハブ [`dependency-policy.md`](./dependency-policy.md) §9 |
| 他リポジトリとの取り込み手順 | ハブ [`dependency-policy.md`](./dependency-policy.md) §8、[`cross-repo-adoption-review.md`](./cross-repo-adoption-review.md) |
| 構成の判断(submodule・monorepo・統合の順序) | [ADR-0014](./adr/0014-repository-structure.md)、[`specs/017-repository-structure/`](../specs/017-repository-structure/spec.md) |
| セキュリティの脅威モデルとレビュー | [`.sdd/security/threat-model.md`](../.sdd/security/threat-model.md)、[`.sdd/reviews/`](../.sdd/reviews/security-review-20261210.md) |
| OWASP の対応表 | [`owasp-llm-top10-mapping.md`](./owasp-llm-top10-mapping.md)、[`owasp-agentic-threats-mitigations-mapping.md`](./owasp-agentic-threats-mitigations-mapping.md) |
| 学習の順序 | `from-genai-to-agentic-ai` の `specs/curriculum`(ハブの [`guide/`](./guide/README.md) とは重複させない。spec 008 R6.1) |
| 先行版の検証記録 | `next-agentic-stack` の `docs/beta-lane/`、`pydantic-ai-sandbox` の `docs/python-prerelease/` |

## 現状を取る

```bash
mise run atlas   # 4 リポジトリの open PR、直近 30 日の merge 数、うち Dependabot(gh の認証が要る)
mise run up      # ローカル起動: compose infra → db:migrate → dev server(.env.local が要る)
mise run down    # compose infra を止める(データのボリュームは残る)
```

`mise run up` は README のクイックスタートの 3 手順(`docker compose up`、`db:migrate`、`dev`)を順に流すだけで、新しい挙動を足さない。
他の 3 リポジトリの起動はそれぞれのリポジトリの README に従う(ポートが重なるので、同時には起動しない)。

## 構成の方針(要点)

[ADR-0014](./adr/0014-repository-structure.md) の要点: submodule も全面 monorepo も採らず、入口を 1 本にしたうえで、学習リポを `from-genai-to-agentic-ai` に集めた
(`genai-lab-ts` → `labs/`、`secure-dev-roadmap` → `security/`、履歴つき)。ハブ、`next-agentic-stack`、`pydantic-ai-sandbox` は独立のまま。
旧 2 リポジトリはアーカイブされ、README に移動先が書いてある。旧リポジトリの PR・issue は移らないので、文書では「旧 repo #NN」と書く。
