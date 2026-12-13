# specs/ の読み方

`specs/` は 1 つの変更ごとの仕様と作業記録の置き場で、**現行の設計の正本ではない**。現行の判断は
[`docs/adr/`](../docs/adr/0014-repository-structure.md)、規範は
[`.sdd/memory/constitution.md`](../.sdd/memory/constitution.md)、全体の入口は
[`docs/ATLAS.md`](../docs/ATLAS.md) と [`docs/README.md`](../docs/README.md) にある。

## まず読むもの

- 迷ったら本表の「いま効いている」列だけ読む。`tasks.md` と `pdca/` は作業ログなので、
  該当 spec の変更に取りかかるときだけ開く(001 の `tasks.md` だけで 2,400 行を超える)。
- 各 spec は `spec.md`(要件)→ `tasks.md`(作業)→ `traceability.md`(要件とテストの対応)の順に読む。
  `traceability.md` は 016 以降は必ず付ける。それ以前は一部の spec にしかない。
- `spec.json` の `phase` が実態に追いついていない古い spec がある(001〜006 は `tasks-generated` のまま)。
  `phase` より、本表と後続 spec の記述を信じる。

## 一覧

| spec | 主題 | いま効いている |
| --- | --- | --- |
| [`001-vaz-ai-update`](./001-vaz-ai-update/spec.md) | 単機能チャットから RAG + マルチエージェント基盤への段階的進化(Phase 1〜5) | 履歴。構成の変遷の記録 |
| [`002-pydantic-enhance`](./002-pydantic-enhance/spec.md) | Pydantic AI / LlamaIndex の強化検討を要件化 | 履歴(`services/agent` の出自) |
| [`003-dependency-security-hardening`](./003-dependency-security-hardening/spec.md) | 2026-07 の advisory 19 件への対応 | 履歴 |
| [`004-debt-closeout-refactor`](./004-debt-closeout-refactor/spec.md) | 保留項目の棚卸し | 履歴 |
| [`005-baseline-recovery-refactor`](./005-baseline-recovery-refactor/spec.md) | 004 の「green」の再検証と復旧 | 履歴 |
| [`006-repo-consolidation`](./006-repo-consolidation/spec.md) | 5 リポジトリの統合([ADR-0003](../docs/adr/0003-consolidation-direction.md)) | 履歴。決定は ADR |
| [`007-cross-repo-adoption-closeout`](./007-cross-repo-adoption-closeout/spec.md) | 横断レビューの残項目の closeout(OWASP 対応表) | OWASP 対応表の根拠 |
| [`008-hub-consolidation-followup`](./008-hub-consolidation-followup/spec.md) | FastAPI レーンの正本、フック配線、TS と `services/api` の結合 | `services/api` ブリッジの根拠 |
| [`009-agent-ui-and-beta-intake`](./009-agent-ui-and-beta-intake/spec.md) | Carbon から shadcn/ui + Tailwind への移行、Python 3.14 | UI 標準の根拠([ADR-0008](../docs/adr/0008-ui-component-standard.md)) |
| [`010-worker-approval-policy`](./010-worker-approval-policy/spec.md) | worker の承認ポリシー | 承認経路の根拠 |
| [`011-node-26-runtime-upgrade`](./011-node-26-runtime-upgrade/spec.md) | Node 24 → 26 LTS | 憲章 2.4.0 の根拠 |
| [`012-worker-image-ci-gate`](./012-worker-image-ci-gate/spec.md) | worker イメージの CI ゲート | `worker-image` ジョブの根拠 |
| [`013-e2e-chromium-webkit`](./013-e2e-chromium-webkit/spec.md) | E2E を Chromium + WebKit に | `playwright.config.ts` の根拠 |
| [`014-harness-design-intake`](./014-harness-design-intake/spec.md) | 外部ハーネス設計の取り込み | [ADR-0011](../docs/adr/0011-harness-design-intake.md)(Proposed) |
| [`015-dependency-cooldown-policy`](./015-dependency-cooldown-policy/spec.md) | 依存クールダウンの表 | [ADR-0012](../docs/adr/0012-dependency-cooldown-matrix.md) |
| [`016-security-review-remediation`](./016-security-review-remediation/spec.md) | セキュリティレビューの修正 | [ADR-0013](../docs/adr/0013-api-access-guard.md) |
| [`017-repository-structure`](./017-repository-structure/spec.md) | 6 → 4 リポジトリの段階統合 | [ADR-0014](../docs/adr/0014-repository-structure.md) |

## 補助ディレクトリ

- [`inherited/`](./inherited/001-agentic-ai-core-p0/spec.md): 旧 `vaz-agentic-ai-next` の P0 spec。参照専用で、組み立て方式は ADR-0003 が置き換えた。
- [`review/`](./review/README.md): 横断検証の再確認記録。正本レビューには書き戻さない。

## 追加するとき

1. 次の番号を取り、`spec.json` / `spec.md` / `tasks.md` / `traceability.md` を置く。
2. 本表に 1 行足す(主題と「いま効いている」先を 1 行で)。
3. 完了した作業の記録は、決定になった時点で ADR に昇格し、spec は履歴として残す。
