<h1 align="center">VAZ-Agentic-AI-Next</h1>

[English](README.md) | **日本語**

---


**VAZ** = **V**ercel AI SDK(堅牢な LLM ストリーミング)× Next.js 16 **A**pp Router(サーバー/クライアント統合アーキテクチャ)× **Z**od v4(厳格なランタイム型検証)。2 apps + 7 つの source-only `@vaz/*` パッケージからなる pnpm monorepo に、opt-in の文書解析・評価サイドカーと、独立した agent API レーンの 2 つの Python サービスを組み合わせています。

React Compiler による最適化ボイラープレートの排除と、Rust 製高速ツールチェーン(Turbopack・Biome・Vitest)により、開発体験と実行速度の最高峰を目指すリポジトリです。

### 学習の始め方

このリポジトリは本番向けの統合ハブです。初めての方は[README の「Where to start (learning path)」](README.md#where-to-start-learning-path)の順(`from-genai-to-agentic-ai` の `security/` → `labs/genai-lab-ts` → 同リポジトリの学習パス → 本リポジトリの [`docs/guide/`](docs/guide/README.md))で読み進めてください。

### はじめに

前提: [mise](https://mise.jdx.dev) をインストール済みであること(Node 26 LTS・pnpm 12・`uv`・gitleaks は `mise.toml` の固定バージョンで mise が用意します。pnpm の厳密なビルドは `package.json#packageManager` を正本とします)。

```bash
mise install                       # Node 26 / pnpm 12 / uv / gitleaks を用意
pnpm install                       # 依存をインストール(git フックも自動で有効化)
cp .env.example .env.local         # provider/auth を設定。ホスト向け URL は localhost
mise run up                        # compose 起動 → db:migrate → 開発サーバー(http://localhost:3000)
mise run down                      # インフラ停止(データボリュームは保持)
```

`mise run up` は `scripts/up.sh` を実行します(docker compose の Postgres・Redis・Inngest・worker を起動し、
冪等な DB migration を適用してから Next.js の開発サーバーをフォアグラウンドで起動)。個別に実行する場合の
コマンドは下記の注意書きにあります。

チャット単体の動作確認だけなら `docker compose --env-file .env.local up -d` は不要ですが、RAG ingest・
durable job・承認フローを試すには Postgres/Redis/Inngest が必要なため
`docker compose --env-file .env.local up -d` + `mise run db:migrate` が前提になります。OIDC ログインを
試す場合は `.env.example` に記載の `AUTH_*` 系変数を設定してください。`POST /api/chat` と
`POST /api/jobs` は既定でサインイン必須です (ADR-0013)。IdP のテナントが無いローカル開発では
`.env.local` に `AUTH_REQUIRED=false` を足してください(レート制限 `RATE_LIMIT_*` は常に有効)。Python サイドカー
(`services/agent`。`--via-parser` ingest や tier2 評価に必要)は opt-in で
`docker compose --env-file .env.local --profile sidecar up -d` で起動します。

`db:migrate` も Next.js(`apps/web` 配下しか見ない)もリポジトリ直下の `.env.local` を読まないため、`scripts/up.sh` が自分のプロセス内で読み込んで両方に渡します。
対話シェルへ export したままにすると、`scripts/up.sh` と `docker compose` のどちらでもシェルの値が
`.env.local` より優先され、後から `.env.local` を編集しても反映されなくなるため避けてください。

### AI プロバイダーの切替

チャット API は環境変数からモデルをリクエスト時に解決します(Zod で検証 — `packages/schemas/src/env.ts`)。

- **Anthropic(デフォルト)**: `.env.local` に `ANTHROPIC_API_KEY` を設定(モデルは `claude-opus-5-5`)
- **OpenAI**: `AI_PROVIDER=openai` と `OPENAI_API_KEY` を設定(モデルは `OPENAI_MODEL`、既定 `gpt-6-sol`)。切り替わるのはチャット / supervisor / judge のモデルのみで、埋め込みは `AI_EMBEDDING_PROVIDER`(Ollama のみ)のまま
- **ローカル LLM(Ollama、API キー不要)**:

```bash
ollama pull granite4.2:latest
AI_PROVIDER=ollama pnpm dev
```

Ollama は `granite4.2:latest` を汎用の既定値とし、リソース制約時は
`granite4.2:3b` / `gemma4:e2b`、品質優先の代替は `gemma4:e4b` を
`OLLAMA_MODEL` に指定します。

### mise タスク

タスクは **mise** で管理します(`mise.toml` が正本)。主なもの:

| 用途                         | mise                        |
| ---------------------------- | ---------------------------- |
| 開発サーバー(127.0.0.1 のみ。LAN へは `mise run dev:lan`) | `mise run dev`               |
| 単体テスト(1 回)               | `mise run test:run`          |
| E2E テスト                     | `mise run test:e2e`          |
| Lint / format チェック          | `mise run lint`               |
| 型チェック                      | `mise run typecheck`          |
| 依存脆弱性 audit                | `mise run audit`              |
| バンドルサイズ検査(要 build)     | `mise run size`               |
| モデル ID ハードコード検出ゲート    | `mise run lint:model-ids`     |
| DB baseline DDL の適用         | `mise run db:migrate`         |
| **集約品質ゲート**              | `mise run check`              |
| Python サイドカー品質ゲート      | `mise run py:check`(`check` 非依存) |
| Python API 品質ゲート            | `mise run api:check`(`check` 非依存) |
| `agent-service.ts` / `api-service.ts`(SSE イベントの JSON Schema を含む)再生成 | `mise run openapi:gen`        |

### 品質ゲート(git フック)

`pnpm install` で `.githooks/` のフックが有効化されます:

- **pre-commit** — staged 差分の秘密情報スキャン(gitleaks)→ lint/format(biome)→ 型チェック(全ワークスペース)→ 単体テスト → `pnpm audit` → モデル ID ハードコード検出ゲート(`scripts/forbid-model-ids.sh`)→ `services/api` の leg(`services/api/` が staged の場合だけ)
- **pre-push** — `services/api` の leg のみ(Ollama が見つかれば local テストと evals。pushed commit が `services/api/` に触れる場合だけ)。ブラウザ E2E は走らせません。`tests.yml` の `e2e` ジョブ(Chromium + WebKit)が E2E の唯一のゲートです。ローカル LLM との実往復は必要なときに `mise run test:e2e:ollama` を手動で実行してください(CI にもありません)

`--no-verify` とフックの無効化は禁止です。緊急時は `Fukuchan77` がその操作ごとに許可した場合に限り実行でき、理由と飛ばした項目を PR に記録して CI で同じチェックを通します。

### サプライチェーン対策

`pnpm audit`(既知 CVE 照合)だけでは防げない攻撃を `pnpm-workspace.yaml` で補完しています。

- `minimumReleaseAge: 1440`: 公開から 24 時間未満のバージョンを解決しない(不正バージョン公開直後の最危険期間を回避)
- `allowBuilds`: 依存の install スクリプトはデフォルトでブロックし、判断を明示的に記録(現在すべて拒否)
- pnpm 自体のバージョンを `mise.toml` で固定
- CI で `pnpm install --frozen-lockfile` + `pnpm audit --audit-level=moderate`

### CI

ランナー使用量を抑えるため、GitHub Actions は **`main` への push と pull request** でのみ発火します(作業ブランチへの中間 push では走りません。ローカルの git フックが一次防衛線です)。実モデルを叩くワークフローは手動 / opt-in です。

- `tests`(`main`+PR)— `lint`(モデル ID ゲート→biome→tsc)・`unit`・`audit`・`e2e`・`bundle-size`・`worker-image` を独立実行し、6 ジョブのいずれかが失敗すると唯一の必須ステータス `gate` が失敗します。`worker-image` は worker の Docker イメージをビルドし、イメージ内で全 worker モジュールの読み込みを確認します(`mise run worker:image`、Docker が必要。実 Postgres/Redis/Inngest での起動は対象外)。`bundle-size` は JS 420 kB / CSS 4.0 kB(brotli)を検査し、`e2e` はインフラなしの Chromium + WebKit で、E2E の唯一のゲートです。ローカル Ollama との実往復は手動の `mise run test:e2e:ollama` です
- `python`(`main`+PR)— `services/agent/**` の変更時のみ path-filter 発火
- `api`(`main`+PR)— `services/api/**` の変更時に `mise run api:check` と Redis live lane を path-filter 実行
- `security-daily`(`cron "0 17 * * *"` + 手動)— 日次のスケジュール実行。pnpm・`services/agent`・`services/api` の 3 依存レーンを別ジョブで監査し、full-history gitleaks も実行します。コミットが無い日でも新規アドバイザリや検出ルール追加を検知します
- `codeql`(`main`+PR+週次 `cron "24 18 * * 0"` + 手動)— `javascript-typescript`・`python`・`actions`(ワークフロー定義)の CodeQL による静的解析(SAST、`build-mode: none`)。検出は GitHub の Code scanning に集まり、週次実行が変更のないコードに対する新規クエリルールの検出を拾います
- `dependency-review`(PR のみ)— base と head の依存マニフェストの差分を見て、`moderate` 以上の advisory で失敗します(`pnpm audit` / `pip-audit` と同じ深刻度の下限)
- `eval-pr`(PR、opt-in)— **`run-eval` ラベル**が付いた PR でのみ実行する LLM judge ゲート(golden set の case ごとに実モデルを呼ぶため)
- `eval-nightly`(`workflow_dispatch` のみ)— golden set の回帰比較。名前に反してスケジュール実行は廃止済みで、リリース前やプロンプト/モデル/ツール変更後に手動で起動します

構成の変遷(旧 root `src/`/`tests/` から現行 monorepo への移行)は [ADR-0003](docs/adr/0003-consolidation-direction.md) と [ADR-0014](docs/adr/0014-repository-structure.md) に記録しています。

## ⚖️ License

[MIT](LICENSE)
