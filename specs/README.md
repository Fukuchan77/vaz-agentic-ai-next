# specs/ の読み方

`specs/` は 1 つの変更ごとの仕様と作業記録の置き場で、**現行の設計の正本ではない**。現行の判断は
[`docs/adr/`](../docs/adr/0014-repository-structure.md)、規範は
[`.sdd/memory/constitution.md`](../.sdd/memory/constitution.md)、全体の入口は
[`docs/ATLAS.md`](../docs/ATLAS.md) と [`docs/README.md`](../docs/README.md) にある。

## まず読むもの

- 迷ったら本表の「現行の情報」列だけ読む。archive の spec は読む必要がない。
- 各 spec は `spec.md`(要件)→ `tasks.md`(作業)→ `traceability.md`(要件とテストの対応)の順に読む。
  `traceability.md` は 016 以降は必ず付ける。それ以前は一部の spec にしかない。
- `spec.json` の `phase` が実態に追いついていない古い spec がある(001〜006 は `tasks-generated` のまま)。
  `phase` より、本表と後続 spec の記述を信じる。

## 一覧

完了した spec は [`archive/`](./archive/) に移してあり、各ディレクトリの `ARCHIVED.md` が現行の情報の置き場を示す。
コード・設定・文書は archive の spec を参照しない(憲章 2.6.0)。

| spec | 状態 | 主題 | 現行の情報 |
| --- | --- | --- | --- |
| [`001-vaz-ai-update`](./archive/001-vaz-ai-update/ARCHIVED.md) | アーカイブ済み | 単機能チャットから RAG + マルチエージェント基盤への段階的進化 | ADR-0003、AGENTS.md |
| [`002-pydantic-enhance`](./archive/002-pydantic-enhance/ARCHIVED.md) | アーカイブ済み | Pydantic AI / LlamaIndex の強化検討 | docs/agentic-engineering-review.md、docs/guide/ |
| [`003-dependency-security-hardening`](./archive/003-dependency-security-hardening/ARCHIVED.md) | アーカイブ済み | 2026-07 の advisory 19 件への対応 | docs/dependency-policy.md |
| [`004-debt-closeout-refactor`](./archive/004-debt-closeout-refactor/ARCHIVED.md) | アーカイブ済み | 保留項目の棚卸し | AGENTS.md |
| [`005-baseline-recovery-refactor`](./archive/005-baseline-recovery-refactor/ARCHIVED.md) | アーカイブ済み | 004 の「green」の再検証と復旧 | ADR-0002 |
| [`006-repo-consolidation`](./archive/006-repo-consolidation/ARCHIVED.md) | アーカイブ済み | 5 リポジトリの統合 | ADR-0003、ADR-0004 |
| [`007-cross-repo-adoption-closeout`](./archive/007-cross-repo-adoption-closeout/ARCHIVED.md) | アーカイブ済み | 横断レビューの残項目の closeout | docs/owasp-*-mapping.md、憲章 |
| [`008-hub-consolidation-followup`](./archive/008-hub-consolidation-followup/ARCHIVED.md) | アーカイブ済み | FastAPI レーンの正本、フック配線、TS と services/api の結合 | ADR-0007、AGENTS.md |
| [`009-agent-ui-and-beta-intake`](./archive/009-agent-ui-and-beta-intake/ARCHIVED.md) | アーカイブ済み | Carbon から shadcn/ui + Tailwind、Python 3.14 | ADR-0008、ADR-0009 |
| [`010-worker-approval-policy`](./archive/010-worker-approval-policy/ARCHIVED.md) | アーカイブ済み | worker の承認ポリシー | AGENTS.md、憲章 |
| [`011-node-26-runtime-upgrade`](./archive/011-node-26-runtime-upgrade/ARCHIVED.md) | アーカイブ済み | Node 24 → 26 LTS | ADR-0010、憲章 |
| [`012-worker-image-ci-gate`](./archive/012-worker-image-ci-gate/ARCHIVED.md) | アーカイブ済み | worker イメージの CI ゲート | AGENTS.md、tests.yml |
| [`013-e2e-chromium-webkit`](./archive/013-e2e-chromium-webkit/ARCHIVED.md) | アーカイブ済み | E2E を Chromium + WebKit に | AGENTS.md |
| [`014-harness-design-intake`](./archive/014-harness-design-intake/ARCHIVED.md) | アーカイブ済み | 外部ハーネス設計の取り込み | ADR-0011 |
| [`015-dependency-cooldown-policy`](./archive/015-dependency-cooldown-policy/ARCHIVED.md) | アーカイブ済み | 依存クールダウンの表 | ADR-0012 |
| [`016-security-review-remediation`](./archive/016-security-review-remediation/ARCHIVED.md) | アーカイブ済み | セキュリティレビューの修正 | ADR-0013 |
| [`017-repository-structure`](./archive/017-repository-structure/ARCHIVED.md) | アーカイブ済み | 6 → 4 リポジトリの段階統合 | ADR-0014 |
| [`018-ci-gate-consolidation`](./archive/018-ci-gate-consolidation/ARCHIVED.md) | アーカイブ済み | CI ゲートの一本化と pre-push の軽量化 | 憲章 2.5.0、AGENTS.md |
| [`019-chat-abort-and-limits`](./archive/019-chat-abort-and-limits/ARCHIVED.md) | アーカイブ済み | チャットの中断伝播、パート型の許可リスト、出力と時間の上限 | [ADR-0013](../docs/adr/0013-api-access-guard.md) |
| [`020-job-progress-and-approval-ui`](./archive/020-job-progress-and-approval-ui/ARCHIVED.md) | アーカイブ済み | ジョブの状態更新、進捗の再表示、承認画面とジョブ投入 | [ADR-0013](../docs/adr/0013-api-access-guard.md) |
| [`021-chat-headers-and-text-cap`](./archive/021-chat-headers-and-text-cap/ARCHIVED.md) | アーカイブ済み | 応答ヘッダー、user 入力の文字数上限 | [ADR-0013](../docs/adr/0013-api-access-guard.md) |
| [`022-authenticated-redis-url`](./archive/022-authenticated-redis-url/ARCHIVED.md) | アーカイブ済み | `REDIS_URL` の既定値廃止、パスワード必須 | [ADR-0013](../docs/adr/0013-api-access-guard.md) |
| [`023-maintenance-cadence`](./archive/023-maintenance-cadence/ARCHIVED.md) | アーカイブ済み | 定例保守(第1・第3水曜)と例外の期限の統一 | [ADR-0015](../docs/adr/0015-maintenance-cadence.md) |
| [`024-api-model-routing`](./024-api-model-routing/spec.md) | 実装済み(承認待ち) | `services/api` の接続先と Ollama の経路 | services/api/CLAUDE.md |

承認が済んだ spec は `archive/` へ移す。

## 補助ディレクトリ

- [`inherited/`](./inherited/001-agentic-ai-core-p0/spec.md): 旧 `vaz-agentic-ai-next` の P0 spec。参照専用で、組み立て方式は ADR-0003 が置き換えた。
- [`review/`](./review/README.md): 横断検証の再確認記録。正本レビューには書き戻さない。

## 追加するとき

1. 次の番号を取り、`spec.json` / `spec.md` / `tasks.md` / `traceability.md` を置く。
2. 本表に 1 行足す(主題と「現行の情報」の置き場を 1 行で)。
3. 完了したら必要な情報を ADR または文書に書き、spec を `archive/` へ移して `ARCHIVED.md` を置く(憲章 2.6.0)。
