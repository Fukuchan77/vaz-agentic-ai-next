# 018-ci-gate-consolidation

## Project Description

ブラウザ E2E を pre-push フックから外し、`tests.yml` の `e2e` ジョブ(Chromium + WebKit)を唯一の E2E ゲートにする。あわせて、`lint.yml` にあった lint を `tests.yml` へ移し、必須チェック `gate` の配下に入れる。

背景: (1) pre-push の E2E は CI の `e2e` ジョブと同じ suite・同じ matrix の二重実行だった。クラウドのサンドボックスでは WebKit を取得できず(spec 013)、push のたびにフックの迂回承認が要った。(2) 必須チェックは `gate` だけという運用だったが、`gate` は lint を待たなかったため、lint が赤でも `gate` は緑になり得た。(3) 実測では、ruleset `protect main` は `enforcement: disabled` で、`required_status_checks` も空である(下の Out of Scope 参照)。

## Requirements

- **R1 (pre-push)**: `.githooks/pre-push` は `services/api` の leg だけを実行する。Playwright と Ollama の検出は削除する。実 LLM の往復は `mise run test:e2e:ollama` を手動で実行する(CI にもない。従来のフックが担っていた範囲で、CI に載せるかは別判断)。
- **R2 (lint)**: lint ジョブ(モデル ID ゲート、biome、型チェック)は `tests.yml` の `lint` ジョブとし、`lint.yml` は削除する。
- **R3 (gate)**: `gate` は `tests.yml` の全ジョブ(`lint` を含む)を `needs` に持ち、各結果を検査する。
- **R4 (退行ガード)**: `tests/repo/ci-workflows.spec.ts` が、`gate` が `tests.yml` の他の全ジョブに依存すること、`lint` ジョブが存在すること、pre-push が Playwright を呼ばないことを固定する。
- **R5 (文書)**: README(英・日)、`AGENTS.md`、憲章「フック負荷配分」を実態に合わせる。憲章は 2.5.0(MINOR、判断の変更)とする。過去の spec の記述は履歴として変えない。

## Non-Functional Requirements

- **NFR-1**: 全 `uses:` は SHA 固定、`permissions:` は `contents: read` のまま(X-1)。
- **NFR-2**: CI の job 名 `lint` は変えない(チェック名が `lint / lint` から `tests / lint` に変わる点だけが差分)。

## Verification

- `tests/repo/ci-workflows.spec.ts` の新しいテスト(Red → Green)。
- 実機: PR の `tests / gate` が `lint` を含めて緑になること。
- Out of Scope / Future Work: ruleset `protect main` が無効で `required_status_checks` が空であることは、GitHub の設定(Settings → Rules)での変更が必要で、本 spec ではコードから変えない。有効化と `tests / gate` の登録は承認者の操作とする。
