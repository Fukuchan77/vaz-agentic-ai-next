# 012-worker-image-ci-gate

## Project Description

worker の Docker イメージをビルドし、イメージ内で全 worker モジュールの読み込みを確認する CI ジョブを追加する。

spec 011 は worker イメージの検証(R6.4・R6.5)をローカルの Docker で行い、「ハブの CI にはイメージをビルドするジョブがなく、本 spec では追加しない(Future Work)」と記録した。その結果、`mise run check` にも CI にもイメージをビルドする経路がなく、ローダー・版のピン・依存の退行は、コンテナが起動する時点(デプロイ)まで見つからない。pnpm 11→12 の更新で Dockerfile のピンだけが取り残され、全ゲートが緑のままだった事例(`tests/repo/container-toolchain-pins.spec.ts`)と同じ種類の盲点である。本 spec はその Future Work を実装する。

## Requirements

- **R1 (CI ジョブ)**: `.github/workflows/tests.yml` に `worker-image` ジョブを追加する。新しいワークフローファイルは作らない(X-14: CI の経路を 1 本に保つ)。
  - R1.1: ジョブは `apps/worker/Dockerfile` を `docker build` する。
  - R1.2: ビルドしたランタイムイメージの中で、`apps/worker/src/*.ts` の全モジュールを `--throw-deprecation` 付きで import し、環境変数なしで読み込めることを確かめる(`DeprecationWarning` は失敗にする)。
  - R1.3: 実 Postgres / Redis / Inngest への接続、worker の起動は対象外とする(durable E2E の領分、ADR-0005)。
- **R2 (必須ゲート)**: `gate`(唯一の必須ステータスチェック)は `worker-image` の成功を必須にする。`needs` と結果の判定の両方に加える。
- **R3 (偽の緑の防止)**: コンテナ内で読み込んだモジュール数が、リポジトリの `apps/worker/src/*.ts` の数と一致し、かつ 0 より大きいことを確かめる(X-3 と同じ考え方)。
- **R4 (ローカル再現)**: CI と同じ検証を `mise run worker:image` で手元でも実行できる。ロジックは `scripts/verify-worker-image.sh` の 1 か所に置き、ワークフローと mise タスクの両方がそれを呼ぶ。
- **R5 (退行ガード)**: `tests/repo/ci-workflows.spec.ts` が、ジョブの存在、スクリプトの呼び出し、`gate` の依存、スクリプトの非空アサートを固定する(ジョブが黙って外れる、または `gate` から外れる事故を防ぐ)。
- **R6 (文書)**: README の CI 節と本 spec を更新する。spec 011 の記述は変えない(履歴として残し、本 spec がその Future Work を閉じる)。

## Non-Functional Requirements

- **NFR-1**: 既存ジョブ(`unit`・`audit`・`e2e`・`bundle-size`)の実行時間と結果に影響しない(独立ジョブ、ホスト側の mise / pnpm 不要)。
- **NFR-2**: Node の版は `mise.toml` が唯一の源のままにする。ジョブは Node 版を宣言しない(spec 011 R2.4 のガードを破らない)。イメージ内の Node は Dockerfile の `ARG NODE_VERSION` が決め、それは既存のガードが `mise.toml` と一致させる。
- **NFR-3**: 全 `uses:` は SHA 固定、`permissions:` は `contents: read` のまま(X-1)。

## Design

- ジョブは `actions/checkout` のあと `scripts/verify-worker-image.sh` を実行するだけ。`ubuntu-latest` に Docker があるため、ホストに mise / pnpm / Node は要らない(イメージ内で Dockerfile が固定した pnpm を入れる経路そのものが検証対象)。
- スクリプトは (1) `apps/worker/src/*.ts` の数を数え 0 なら失敗、(2) `docker build`、(3) `docker run --entrypoint node ... --import ./register-typescript-loader.mjs --eval` で `src/*.ts` を全て import し `all-loaded N` を出力、(4) N が (1) と一致しなければ失敗、の順に動く。`start.ts` は起動を `import.meta.main` の内側に置くため、import は接続を開かない。
- spec 011 の V-5(`do.md`)で手作業で行った「全モジュールの読み込み(`all-loaded 7`)」と同じ検証を、モジュール一覧のハードコードをやめて自動化する(新しい `src/*.ts` は自動で対象になる)。

## Verification

- `tests/repo/ci-workflows.spec.ts` の新しい 3 テスト(Red → Green、`mise run check` の一部)。
- 実イメージの検証は CI の `worker-image` ジョブで行う。作業環境(クラウドのサンドボックス)には Docker デーモンがなく、ビルドと実行はこの PR の CI 結果で初めて確認される。ローダー部分のスクリプト(eval)は、同じローダーと簡易な `.ts` で手元の Node で動作を確認した。

## Out of Scope / Future Work

- 実 Postgres / Redis / Inngest に接続した worker の起動と再起動をまたぐ durable E2E(ADR-0005、spec 011 と同じ未了項目)。
- Docker レイヤーキャッシュ(`docker/build-push-action` + GHA cache)。実行時間を見てから判断する。
- イメージの脆弱性スキャン(Trivy など)。別の判断として扱う。
