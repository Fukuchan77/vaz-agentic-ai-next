<!--
SYNC IMPACT REPORT
Version Change: 2.6.0 → 2.7.0（MINOR: `--no-verify` の扱いという判断の変更を含むため）
Bump criterion: 宣言済みの版の変更は、意図した版上げ（判断の変更）を MINOR、実態への追随（強制された訂正）を PATCH とする。
Modified Principles（存在しないパス・CI ジョブ・ツール名を現状に合わせて訂正）:
  - 2. 層の責任境界 → 型の真実源と検証テスト。`sdk_version` 定数の規則は対象が無いため削除
  - 3. 4 層防御 → CI ジョブ名。`ALLOW_MODEL_REQUESTS = False` は `services/api` の conftest に実装した
  - 5. 単一経路 → エンドポイント名とレート制限の場所
  - 6. コンテキスト → ツール数の機械検証は未実装なので、目視確認に訂正（上限 20 は不変）
  - 11. 依存 → uv の 2 レーンの記述と検証手段
Modified Sections:
  - Additional Constraints / フック負荷配分 → `--no-verify` は原則禁止。`Fukuchan77` が操作ごとに許可した場合だけ実行できる（2026-12-29 の決定）
  - Additional Constraints → Turborepo の記述を削除、Python 3.15 の理由を `onnxruntime` だけに訂正、
    生成物の場所、pip-audit の起動形、Dependabot の fastapi ignore（撤去済み）、evals と pre-commit の記述
Added Sections:
  - none
Removed Sections:
  - none
Templates Status:
  ✅ README.md / README.ja.md / AGENTS.md / フックのメッセージ - `--no-verify` の扱いを同じ内容に更新
Deferred Items:
  - TODO(BRANCH_COVERAGE_THRESHOLD): 実測ベースライン取得後に確定（継続）
-->
# vaz-agentic-ai-next Constitution

本憲章は継承元の設計書（`specs/inherited/001-agentic-ai-core-p0/`、参照専用）の設計原則 7 件を統治規範として
昇格し、SDD ワークフロー側の規範 4 件を追加したものである。各原則には**検証方法**を併記する。
検証方法を持たない原則は適合判定ができないため、本憲章には置かない。

## Core Principles

### 1. マルチエージェント化はトークン対価で正当化する

マルチエージェント構成の採用は、継承元設計書の判断フローを通過した場合に **のみ** 許される。
通過には次の 3 条件すべてを満たすことが MUST である。

- (a) タスクが本質的に幅優先探索である
- (b) 単一エージェントでのコンテキスト汚染またはツール数超過を **実測済み** である
- (c) 約 15 倍のトークンコストを回収できる根拠がある

いずれかを欠く場合は単一エージェント + ツールで実装する。P2P swarm は無条件に禁止する。

**根拠**: エージェントはチャット比約 4 倍、マルチエージェントは約 15 倍のトークンを消費する。
一方でリード + サブエージェント構成は単一比 90.2% の性能改善を示した。対価と便益の双方が大きいため、
判断を個別事例ごとに実測へ委ねる。

**検証**: `/sdd-analyze` および各フェーズ後の敵対的レビューで、3 条件の実測記録の有無を確認する。
記録のない導入は設計差し戻しとする。

### 2. 層の責任境界を型で固定する

知覚層（LlamaIndex）／推論層（Pydantic AI）／表現層（AI SDK）の境界を越えるデータは、
Pydantic モデルまたは Zod スキーマで検証されていることが MUST である。非検証データの越境を禁ずる。
Python の FastAPI レーンの Pydantic モデルをサービス境界の型の単一の真実源とし、TS 型は生成物
（`packages/schemas/src/generated/`、`mise run openapi:gen`）として導出する。

境界スキーマを追加するときは、`satisfies z.ZodType<Generated>`（欠落フィールド・型不一致を検出）と
JSON Schema 形状比較（余剰フィールドを検出）の **両方** を必ず維持する。片方だけでは余剰フィールドが
検出できない。

**例外の明示**: `services/api` の SSE 応答（`/v1/agent/stream`）は OpenAPI 文書にイベント形状が現れないため、
イベントの union は JSON Schema として別にエクスポートし、コントラクトのドリフトテストで固定する。
`apps/web` の `/api/chat` の UI Message Stream はこの型パイプラインの対象外であり、Playwright E2E が
プロトコルの回帰検出器である。E2E を受け入れ基準から外すことを禁ずる。

**検証**: `packages/schemas/tests/contract-drift.spec.ts`、
`packages/schemas/tests/api-service-contract-drift.spec.ts`、
`services/api/tests/unit/test_hub_contract_snapshot.py`、および CI の `e2e` ジョブ。

### 3. 確率的振る舞いは 4 層で防御する

テストは Unit（決定論）／Integration（`FunctionModel`）／E2E（実プロトコル）／Evals（確率的定量評価）
の 4 層に分離することが MUST である。各層は「保証すること」と「保証しないこと」を明示する。
ある層に別の層の保証を期待してはならない（例: Unit テストでプロトコル適合を検証しない）。

Unit / Integration 層で実 LLM を呼ぶことを禁ずる。`services/api` は `models.ALLOW_MODEL_REQUESTS = False` を
conftest で実 LLM レーン（`tests/local/`）以外の全域に適用し、`tests/unit/` では autouse fixture で
ソケットも遮断する。TypeScript の Unit テストは `tests/setup/hermetic-network.ts` で未モックの通信を失敗させる。

テストは **非空虚（non-vacuous）** であることが MUST である。実装を壊したときに落ちることを確認していない
テストは、テストとして数えない。live LLM レーンは `EXPECT_LIVE_TESTS` で期待件数を固定し、
0 件収集で緑になる経路を塞ぐ。

**検証**: CI の `tests.yml`（`unit` / `e2e`）、`api.yml`（`api:check` と `api:test:redis`）、`python.yml`、
および `EXPECT_LIVE_TESTS` による件数アサート。

### 4. 可観測性は後付けしない

Logfire / OpenTelemetry は MVP の第 1 コミットから有効にすることが MUST である。
計装は `logfire.instrument_pydantic_ai()` をプロセス起動時に一括で行い、`Agent(...)` の引数では行わない。
Logfire の初期化は fail-soft とし、可観測性の失敗が起動を止めてはならない。

本番トレースを評価ケースへ変換するデータフライホイールを設計の前提とする。
ダッシュボード構築前に、累積トークンの属性名（`gen_ai.aggregated_usage.*` か `gen_ai.usage.*` か）を
決定し ADR に記録することが MUST である。既定は `use_aggregated_usage_attribute_names=True` である。

**検証**: P1 の受け入れ基準（span ツリーが出ること、属性名が ADR に記録されていること）。

### 5. 既存の単一経路に合流させる

新しい publish 点・throw 点・スキーマ・語彙を追加する前に、**既存の単一経路に合流できないかを先に検討する**
ことが MUST である。ガードレールは 1 か所、監査ログの発火点は 1 か所、embedding の書き込みは 1 パッケージ
（`packages/rag` の single-writer）を維持する。

単一経路を迂回する新エンドポイントは、保証を **静かに** 失う。したがって `services/api` の
`/v1/agent/chat` と `/v1/agent/stream` は 5 層
（境界防御 → 表現統合 → ガードレール → 推論 → 知覚）をこの順で通過することが MUST であり、
層 1（`verify_api_key` / `enforce_llm_rate_limit`）と層 3（`build_guarded_toolset()`）は省略不可である。
サブエージェントからの内部呼び出しを追加する場合も、同じレート制限（`app/middleware/rate_limit.py`）を通す。
評価の baseline は既存の形式に合流させ、別系統を新設しない。

**egress 単一経路（v1.3.0 で追記）**: `apps/web` の job/approval 経路における監査の発火点は
`apps/web/src/lib/approvals.ts` の `recordApprovalDecisions` の **1 か所** でなければならない（MUST）。
`apps/web/src/app/api/jobs/**` および `apps/web/src/lib/**` 内で他のファイルが `audit.record(` を
呼ぶことを禁ずる。この唯一性は `tests/repo/egress-policy-bypass.spec.ts` が機械的に検証する
（走査対象に `packages/agents/**` は含めない——ツール実行監査は `audit-hook.ts` の fail-loud 経路が
別に担う）。

**検証**: 各フェーズ後の敵対的レビューで、producer 側と caller 側の両方を grep し
「契約は定義されたが結線されていない」欠陥を探す。ガードレール E2E で未認証呼び出しが失敗することを証明する。
`tests/repo/egress-policy-bypass.spec.ts` が機械検証する（非空アサート先行）。

### 6. コンテキストは有限のアテンション予算として扱う

コンテキストウィンドウを容量ではなく枯渇資源として扱うことが MUST である。

- (a) システムプロンプトとツール応答は「モデルの意思決定に効く最小の高シグナル情報」に絞る
- (b) 検索結果を先読みで全件積まず、必要になった時点で取得する（just-in-time retrieval）
- (c) 長時間タスクには compaction／構造化ノートテイキング／サブエージェント分離のいずれかを選ぶ
- (d) サブエージェントの出力は **要約単位で** 親へ統合する。生の探索ログを親へ流してはならない

1 エージェントあたりのツール数は **20 以下** が MUST である。超過時はサブエージェント分割または
Tool RAG（`capabilities.ToolSearch`）で対処し、上限の引き上げは選択肢にしない。
ツールの docstring は「何をするか」ではなく「いつ使うか」を書き、ツール名はリソースで名前空間化する。

**検証**: ツール数の上限と (a)〜(d) は敵対的レビューでの目視確認（ツール数の機械検証は未実装）。

### 7. 自律性は較正し、監査可能性で裏書きする

承認ゲート（`requires_approval` / `needsApproval`）は **取り消し不能または高リスクな操作にのみ** 付与する
ことが MUST である。それ以外は `AuditTrail` による事後監査でカバーする。
承認要否を実行時ヒューリスティックで動的に決めてはならない。追加は必ずコミットレビューを経た明示的変更とする。

**クライアント提出構造体への承認要否フラグの追加を禁ずる**（MUST NOT）。具体例:
`workflowStepSchema` に `requiresApproval` を追加して `POST /api/jobs` が受け取った値から読む方式は
採らない。承認要否がクライアント制御下に落ちるため、信頼境界（§6.3）に反する。
述語は常にコミット済みのサーバ側コードに置く（`requiresApprovalForKind` の形）。

**根拠**: 本番テレメトリでは permission prompt の 93% が内容を読まれずに承認されており、経験を積むほど
自動承認率が上がる（新規約 20% → 約 750 セッション経験者で 40% 超）。承認ダイアログを広く置くほど
防御は名目化する。

安全性はモデル・ハーネス・ツール・環境の **4 層の責任分界** として設計し、1 層に閉じない。
`VercelAIAdapter` の信頼既定（`manage_system_prompt='server'`, `allow_uploaded_files=False`,
`allowed_file_url_force_download=frozenset()`）を変更してはならない。最後の値に `'allow-local'` を
与える経路が CVE-2026-25580 の SSRF である。

**承認経路の 6 防御（D1〜D6）— v1.3.0 で追記**:

`apps/web` の job/approval 経路（`POST /api/jobs/:id/approve` ＋ `GET /api/jobs/:id/stream`）は
以下の 6 防御を **すべて** 維持しなければならない（MUST）。

- **D1 — 履歴注入のスキーマレベル封鎖**: 承認リクエストは `z.strictObject` で検証し、
  会話履歴・`usage`・`model` を名乗るフィールドを **定義しない**。送信された場合は 400 で拒否する。
  `approvalDecisionSchema` / `approvalDecisionSetSchema` / `approvalRequestSchema` が
  `packages/schemas/src/workflows.ts` の単一の真実源である。
- **D2 — consume-once ＋ 存在秘匿**: `job_step` テーブルの複合 PK `(job_id, step_id)` が
  DB 層で consume-once 唯一性を保証する。`approval_state` は `pending` → `consumed` の一方向のみ許し、
  逆方向 API を持たない。unknown / in-flight / consumed の 3 ケースを **区別しない単一の値**
  `not-claimable` として返し、HTTP ステータスは `submittedAs` に基づき 1 か所のみで生成する
  （識別子・状態語をレスポンスに載せない）。
- **D3 — 境界を跨ぐ usage 予算**: `JOB_TOKEN_BUDGET` を `aiEnvSchema` に持ち、ジョブの累積
  トークン使用量が上限を超えた場合は 429 を返す。予算超過時は対象を **消費済みのままコミットし**
  再試行を防ぐ（post-claim チェック）。累積 usage は `job_step.total_tokens` の `SUM` で取得し、
  SSE 公開契約（`jobEventTypeEnum`）には載せない。
- **D4 — マスク済み監査の単一 fail-soft 境界**: `recordApprovalDecisions` は承認経路の
  **唯一の監査発火点** であり、`args` にはキー名のみを記録し値は載せない。
  失敗しても再開を止めず成功時と同じステータスを返す。
- **D5 — pending set の原子性**: `claimPending` は `sum(total_tokens)` の読み出しと
  条件付き `UPDATE` を **1 トランザクション** で実行し、影響行数が決定数と一致しないときは
  全体をロールバックする（いずれの対象も消費しない）。
- **D6 — egress ポリシーの回帰スキャン**: `tests/repo/egress-policy-bypass.spec.ts` が
  `apps/*/src/**` + `packages/*/src/**` を走査し、メールアドレス形リテラルおよび許可リスト判定の
  短絡を検出する。除外例外パスの非空性・実在をアサートし、走査ファイル数の非空アサートを先頭に置く。

これらの防御は `pydantic-ai-sandbox` の `patterns/hitl/` から取り込まれた。
`/api/chat` の「サーバ側履歴が正」への転換と `services/api`（verbatim subtree）への適用は
スコープ外である。

**検証**: P4 の受け入れ基準（approve / deny / malformed の E2E ケース）とレビューでの承認範囲確認。
承認対象ツールが取り消し不能・高リスク操作に限定されていることをレビューで確認する。
`tests/repo/egress-policy-bypass.spec.ts` の D6 アサートが機械検証する。

### 8. 事実は実測で確定する

ライブラリ API・バージョン解決・ツールの振る舞いに関する主張は、**実測を根拠として** 記録することが
MUST である。机上の推測、ドキュメントの記述のみ、過去の記憶を根拠にしてはならない。

- シグネチャは `inspect` で確認し、誤りが疑われる呼び出しは実際に実行して例外を再現する
- バージョン更新の採否は実インストールで確認する
- 「なぜこのバージョンに固定したか」はコード上のコメントとして残す
- 誤りが判明した記述は訂正ではなく **削除** し、実測結果で置き換える

**根拠**: 本仕様は v1.0 → v1.5 の過程で、`output_retries` の非存在、`dispatch_request` の非合成性、
turbo の Python タスク語彙（`typecheck` は `<NONEXISTENT>`、正しくは `check`）など、机上判断が実測で
覆された事例を複数記録している。

**検証**: `research.md` に investigation として記録されているか、`spec.json` の
`analysis_derived_decisions*` に MEASURED の根拠が付いているかを `/sdd-analyze` で確認する。

### 9. テストを先に書く

実装コードは、それを要求する失敗するテストより先に書いてはならない（MUST NOT）。
RED（失敗を確認）→ GREEN（最小実装）→ REFACTOR の順序を守る。
既に動くコードに合わせて後からテストを書く行為を禁ずる。

テストが予期せず落ちたときは、抑止・スキップ・リトライではなく **停止して根本原因を特定** することが
MUST である。原因を理解しないままの再実行を禁ずる。

**検証**: `tdd-enforcement` skill の適用、およびコミット履歴でテストが実装に先行しているかのレビュー。
カバレッジのしきい値は TODO(BRANCH_COVERAGE_THRESHOLD) として次回改正で確定する。

### 10. 段階ゲートを飛ばさない

実装は 継承元設計書のロードマップ順（P0 → P8）に進め、各フェーズは **前フェーズの受け入れ基準を満たしてから**
開始することが MUST である。フェーズの並行実行・順序入れ替え・受け入れ基準の事後緩和を禁ずる。

各フェーズ完了後、**新規コンテキストで敵対的レビューを 1 回** 実施することが MUST である。
継承元設計書で検出された欠陥（ガードレール未結線、挿入不可能な層）はいずれもこの方法で検出された欠陥である。

SDD の要件フェーズは **人間の承認** を必須とする。仕様フェーズの一括自動承認を禁ずる。
誤読された要件は下流のすべてが継承する。

P8 に到達しないことは失敗ではない。§5.1 のゲートを通過するものがなければ、単一エージェント構成が完成形である。

**検証**: `spec.json` の `approvals` と `phases`、および各フェーズのレビュー記録。
レビュー報告は 1 ラウンド 1 ファイルとし、前ラウンドの報告を上書きしない（上書きにより未解決 CRITICAL の
見落としが実際に発生している）。

**記録の永続性（v2.1.0 で改訂）**: `.sdd/` は原則として `.gitignore` 対象の作業領域だが、
`.sdd/memory/constitution.md` と `.sdd/steering/*.md` は git 追跡対象の明示的な例外である。
前者は本憲章の正本、後者は SDD コマンドが共有するプロジェクト横断パターンとして永続化する。
詳細レポートの置き場所として `.sdd/` の他のパスを使ってよいが、**承認判断の根拠となる記録
（ラウンドごとの判定・未解決 CRITICAL・どの指摘がどこで閉じたか）は git 追跡対象に置くことが MUST である**。

### 11. 依存とバージョンは宣言に従う

`plan.md` に宣言されていない第三者依存の追加を禁ずる。追加が必要なときは先に plan を改正する。
インフラの新規プロビジョニング・構築も同じ規律に従う。

バージョン制約には 2 種類あり、**区別して記録する** ことが MUST である。

- 「新しすぎる版を選ばせない」ピン（例: `chromadb<1.0`, `services/api` の Python 3.14 固定）
- 「古い脆弱版へ後退させない」対処（例: `openai` extra の省略）— 上流が制約を解消した時点で外す

撤去条件と監視対象が異なるため、両者を同じ「ピン」として扱ってはならない。

**Python の 2 レーンは独立した uv プロジェクト（v1.2.0 で追記、2.6.1 で現状に合わせて訂正）**:
`services/api` と `services/agent` を同一の uv workspace にまとめることを禁ずる。workspace は単一の
`uv.lock` に束ねるため、レーンごとに異なる解決（interpreter と脆弱版への対処）を表現できない。

モデル ID をコードおよび文書にハードコードしてはならない（MUST NOT）。環境変数から解決し、
allowlist を 1 か所に集約する。

**検証**: pre-commit のモデル ID ハードコード検出、CI の `audit` と `security-daily.yml`、
`tests/repo/ci-workflows.spec.ts`（GH Actions の 40 桁 SHA ピン）。

## Additional Constraints

**ツールチェーン**: 版の正本はツールごとに 1 か所とする。他の箇所（`mise.toml` の pnpm major、Dockerfile の
`ARG` / `FROM`、`requires-python`、Ruff / pyright の target 等）は正本に追随させ、ガードテストがある箇所はそれで一致を検証する。
Node 26 LTS（26.15.1）・uv 0.14.0・gitleaks 8.30.1 は `mise.toml`（exact pin）、pnpm 12 系は root `package.json` の `packageManager`（完全固定）が正本である。
Python はレーンごとの `.python-version`（uv が interpreter を選ぶときに読むファイル）が正本であり、root の `mise.toml` は
Python の版を持たない。
`services/api` は Python 3.14、`services/agent` は Python 3.13 とし、片方の版上げはもう片方を動かさない。
Python 3.15 は、`services/api` の依存（`chromadb<1.0` → `onnxruntime`）に cp315 の wheel が揃うまで
`services/api` に採用しない（再評価の条件は [`docs/dependency-policy.md`](../../docs/dependency-policy.md) §8.1 に置く）。
TypeScript はルートワークスペースで 7.x 安定版を採用し、`openapi-typescript` によるコード生成のみ `@vaz/schemas` 内の TypeScript 6.0.3 に隔離する（ADR-0009。上流の TS 7 対応後に一本化）。
コマンドは推測せず `mise.toml` を読む。素の `ruff` / `pytest` / `biome` を直接叩かず、
`mise run <task>` → `uv run` → `pnpm exec` の優先順で実行する。

**2 つの Python FastAPI アプリを統合しない**: `services/agent` は **ステートレス** サイドカー
（DB / Redis / FS を持たず、テストはソケットを開かない）、`services/api` は **ステートフル** エージェント API。
責務が直交しており、統合は `services/agent` のステートレス性を壊す。pgvector への書き込みは
`packages/rag` のみ（single-writer）。両者のバージョン制約が非対称であることは意図的な設計である。

**`dispatch_request` の禁止**: `VercelAIAdapter.dispatch_request()` は完成した `Response` を返すため、
`AsyncIterator[T] -> AsyncIterator[T]` 形状のライフサイクル層を前後に挿入できない。
`from_request()` → `run_stream()` → ライフサイクル層 → `encode_stream()` に分解する。
これは API レベルの必然であり、様式の選択ではない。プロトタイプ以外での使用を禁ずる。

**生成物はコミットする**: `packages/schemas/src/generated/` を gitignore してはならない。差分そのものが API 契約変更のレビュー単位である。出力先は生成器ごとに分離し、
混在させない（混在すると 2 つの OpenAPI 文書が衝突し、どの変更がドリフトを生んだか追えなくなる）。
`apps/web/AGENTS.md` のようなツール生成ファイルもコミットする。

**ログと秘密情報**: 構造化ログのみ（JSON または key=value）。生のユーザープロンプトおよび生のツール入出力を
`logger.*` に出してはならない。ツール引数は `AuditTrail` / `AuditSink` にのみ送る。
秘密情報・トークン・PII は境界でリダクトする。`.env` をコミットしない。

**入力検証の位置**: 検証はシステム境界（HTTP ハンドラ、CLI、外部 API）でのみ行う。内部コードは信頼し、
起こり得ない状態に対する防御的 null チェックを追加しない。暗号は検証済みライブラリのみを用い、
プリミティブを自作しない。

**サプライチェーン**: `minimumReleaseAge: 1440`（公開 24 時間未満を解決しない）。`allowBuilds` の各エントリは
監査理由のコメントを必須とし、`false` は「未審査」ではなく「審査して拒否」を意味する。
CI は `--frozen-lockfile` を強制する。ロック更新の差分は **ダウングレード行がないか** を目視確認し、
PR 本文に `pip-audit` / `pnpm audit` の **出力そのもの** を貼る（「監査は通った」という要約では不十分）。
`pip-audit` の起動と `--ignore-vuln` の一覧は `mise.toml` の `py:audit` / `api:audit` に一本化する。

**CI / GH Actions のセキュリティ**: すべての `uses:` を**40 桁の完全な SHA** でピンすることが MUST である。
あわせて各ワークフローに**最小権限の `permissions:` を宣言する**ことが MUST である。
SHA ピンの目的は未審査コードの実行を防ぐことだが、実行された場合の影響半径を決めるのは `permissions:` であり、
両者は対で意味を持つ。
> **現状（2026-10-03 実測）**: `.github/workflows/*.yml` の `uses:` は 40 桁 SHA に固定され、
> 各 workflow は `permissions:` を宣言している。`tests/repo/ci-workflows.spec.ts` が workflow の非空性、
> 全 `uses:` の SHA pin、全 workflow の `permissions:` を非空虚に検査する。時点依存の移行作業ではなく、
> この guard を継続して緑に保つことが適合条件である。

**Evals しきい値**: 初期は基準値の計測・記録のみでブロックしない。2 週間後に記録値の 95% をしきい値として
`eval-pr.yml` のブロックを有効化する。**しきい値の引き下げは PR で明示的に行う**。テストを通すための暗黙の引き下げを禁ずる。

**フック負荷配分**: pre-commit は速いものだけ（gitleaks, biome, tsc, vitest, audit, モデル ID 検出、
`services/api` を変更したときは ruff と ty）。pre-push は `services/api` の Ollama 依存 leg だけ。ブラウザ E2E と重い監査は CI（`tests.yml` の `e2e` と `gate`）。実 LLM の往復は手動。
`.githooks/pre-commit` を単一の入口とする。`--no-verify` とフックの無効化は禁止する（MUST NOT）。緊急時は、`Fukuchan77` がその操作ごとに明示的に許可した場合に限り実行できる。理由と飛ばした項目を PR に記録し、CI で同等のチェックを必ず通す。

**spec 参照規則（2.6.0）**: (R-A) 完了した spec は `specs/archive/` へ移し、各ディレクトリの `ARCHIVED.md` で参照不要であることを明示する。(R-B) 成果物のコード・設定・文書は spec のパス・番号・要件 ID（`R5.1`、`Req 4.3` など）を参照しない。必要な情報は文書または ADR に書く。例外は spec 索引（`specs/README.md`）、`.sdd/` の記録、追記専用の `docs/cross-repo-adoption-review.md`。`tests/repo/no-spec-references.spec.ts` が機械検証する。

**文書の一体変更**: リポジトリルートの `AGENTS.md` と `CLAUDE.md` は単一の変更単位である。片方だけを編集しない。
仕様と文書の散文は日本語、ルートのエージェント向け指示は英語で維持する。

## Governance

- **Authority**: 本憲章はアドホックな判断に優先する。矛盾は本憲章を優先して解決する。
  ただし本憲章は継承元の設計書を置き換えない。個別の実装規約は文書と ADR が詳細を持ち、
  本憲章は「どの判断基準が譲れないか」を定める。仕様書側の記述が本憲章の原則と矛盾する場合は、
  仕様書を改訂するか本憲章を改正するかを明示的に決定し、両者を同時に更新する。
- **Amendment procedure**: 変更提案 → レビュー → バージョン昇格 → Sync Impact Report への記録。
  原則の追加・削除・再定義は、影響する `plan.md` / `tasks.md` / テンプレートの同期確認を伴う。
- **Versioning policy**（セマンティック）:
  - MAJOR: 後方非互換な変更（原則の削除・再定義）。
  - MINOR: 原則・節の追加、または実質的な拡張。
  - PATCH: 明確化・表現修正。
- **Compliance review**: 設計とタスクを MUST 原則に対して検査する（`/sdd-design`, `/sdd-tasks`,
  `/sdd-analyze`）。加えて原則 10 に従い、各実装フェーズ完了後に新規コンテキストで敵対的レビューを行う。
  適合判定は 1 ラウンド 1 ファイルで残し、過去のラウンドを上書きしない。
- **本憲章の正本**: `.sdd/memory/constitution.md`（git 追跡対象）。他のパスの文書は案内または履歴であり、正本ではない。
- **Persistent steering**: `.sdd/steering/*.md` は product、technology、structure と追加ドメインの
  判断パターンを保持する。個別ファイルや依存の一覧ではなく、新規コードの配置・採否を変える原則だけを記録する。

## 改訂履歴

| 版 | 日付 | 種別 | 主な変更内容 |
| :--- | :--- | :--- | :--- |
| 1.0.0 | 2026-08-29 | 初版 | spec-agenticai-core.md §1.1 の 7 原則を統治規範として昇格。原則 8〜11（実測主義・TDD・段階ゲート・依存規律）を追加。Additional Constraints / Governance を新設 |
| 1.1.0 | 2026-08-29 | MINOR | 憲章の正本を `specs/memory/constitution.md`（git 追跡対象）へ移設。 |
| 1.2.0 | 2026-08-31 | MINOR | 原則 7 にクライアント提出構造体への承認フラグ禁止を明記（spec §6.4.3）。原則 11 に uv workspace 単一 lock と二層バージョン方針の非両立（R14）を反映。CI / GH Actions 欄に SHA ピンと `permissions:` の対の意味を追記 |
| 1.3.0 | 2026-09-22 | MINOR | 原則 7 に D1〜D6 の 6 防御（履歴注入封鎖・consume-once＋存在秘匿・usage 予算・監査単一 fail-soft 境界・pending set 原子性・egress ポリシー回帰スキャン）を規則として追記（spec 007-cross-repo-adoption-closeout）。原則 5 に egress 単一経路の機械検証ルール（`recordApprovalDecisions` の唯一性）を追記 |
| 1.3.1 | 2026-09-24 | PATCH | Additional Constraints のツールチェーン記述を実態に合わせて訂正（pnpm 11.24.0 → 12 系。`mise.toml` / `packageManager` / `apps/worker/Dockerfile` がすでに 12 系へ移行済みで、憲章だけが旧値を保持していた — Governance「矛盾は両者を同時に更新する」に基づく）|
| 2.0.0 | 2026-10-03 | MAJOR | 正本を `.sdd/memory/constitution.md` へ移設し、`.gitignore` に憲章だけの追跡例外を追加。正本パスを前提とするツールとの後方互換性が変わるため MAJOR とした。旧 `specs/memory/constitution.md` はリンク互換の案内として維持。 |
| 2.1.0 | 2026-10-03 | MINOR | `.sdd/steering/` を persistent project knowledge として追跡対象に追加し、product / technology / structure の判断パターンを bootstrap。原則 10 と Governance に steering の永続性と粒度を追加。 |
| 2.1.1 | 2026-10-03 | PATCH | CI / GH Actions の「現状」を実装済みの SHA pin・`permissions:`・`tests/repo/ci-workflows.spec.ts` に合わせて事実訂正。規範自体は変更なし。 |
| 2.2.0 | 2026-10-05 | MINOR | ルートワークスペースで TypeScript 7.x を採用し、OpenAPI codegen 向けに @vaz/schemas に TypeScript 6.0.3 を隔離（ADR-0009、TODO(TYPESCRIPT_MAJOR) を解消） |
| 2.3.0 | 2026-10-06 | MINOR | `services/api` を Python 3.14 へ上げ、`services/agent` は 3.13 に据え置くとレーン別に明記。slowapi を理由とする文を削除し、版の正本をツールごとに明記（Python はレーンの `.python-version`）。Python 3.15 の非採用条件を追加（spec 009 R7） |
| 2.3.1 | 2026-11-14 | PATCH | Additional Constraints のツールチェーン記述を実態に合わせて訂正（uv 0.12 系 → 0.13 系。uv 0.13.4 未満が同梱する CA ストアの脆弱性 GHSA-hq85-5cpj-mr62 の修正が 0.12 系に無く、正本の `mise.toml` を 0.13 へ上げたため）。規範自体は変更なし。 |
| 2.4.0 | 2026-11-15 | MINOR | Node の正本の版を Node 24 LTS → Node 26 LTS へ上げた（意図した版上げのため MINOR。ベータレーンの検証記録は `next-agentic-stack` PR #77）。worker ローダー（ADR-0010）と Dockerfile の pnpm の入れ方を両対応に直したうえで、`mise.toml`、worker の `ARG NODE_VERSION`、`engines.node`、`@types/node` の据え置きを 26 に揃えた（spec 011）。規範（原則 1〜11）は変更なし。 |
| 2.5.0 | 2026-12-13 | MINOR | フック負荷配分を改めた。ブラウザ E2E を pre-push から外し、CI の `e2e` ジョブ（Chromium + WebKit）を唯一の E2E ゲートにした（二重実行の解消と、クラウドで WebKit を取得できず push のたびに迂回が要る問題の解消。spec 018）。原則 1〜11 は変更なし。 |
| 2.6.0 | 2026-12-13 | MINOR | spec 参照規則（R-A: 完了 spec は `specs/archive/` へ、R-B: 成果物は spec を参照しない）を追加。本文の spec 引用を文書・ADR 参照に置換。`AGENTS.md` と同時に更新。 |
| 2.7.0 | 2026-12-29 | MINOR | `--no-verify` とフックの無効化を原則禁止とし、`Fukuchan77` が操作ごとに許可した場合だけ実行できると改めた。あわせて、継承元から残っていた、ハブに存在しないパス・CI ジョブ・ツールの記述（py-schemas、turbo、`/v1/chat`、`apps/agent-api`、tool-count-check など）を現状に合わせて訂正。Python 3.15 の非採用理由を `onnxruntime` だけに訂正。`ALLOW_MODEL_REQUESTS = False` を実装。 |

### 未決事項（Deferred）

- **TODO(BRANCH_COVERAGE_THRESHOLD)**: 分岐カバレッジの数値しきい値は P0 で `vitest --coverage` /
  `pytest` の実測ベースラインを取得したあと、次回改正（MINOR）で確定する。根拠のない数値を先に固定すると
  原則 8（実測主義）に反するため、意図的に保留する。

---

**Version**: 2.7.0 |
**Ratified**: 2026-08-29 |
**Last amended**: 2026-12-29
