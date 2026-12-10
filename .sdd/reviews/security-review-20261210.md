# Security Review — vaz-agentic-ai-next (full repo, HEAD 610e5f3)

- 日付: 2026-12-10
- 対象: リポジトリ全体 (HEAD `610e5f3`, clean `main`)。差分がないため、脅威モデルのエントリポイントから集めた候補 13 件を判定した
- 脅威モデル: [`.sdd/security/threat-model.md`](../security/threat-model.md) (`Intent: PRODUCTION`)
- 手法: `security-audit` Stage 3–5 (`triage-rules.md` R01–R12)。静的読解のみで、エクスプロイトは実行していない
- 過去の判断: `.sdd/reviews/security-review-*.md` は存在しない。[`.sdd/security/reviewed-decisions.md`](../security/reviewed-decisions.md) にも今回の `file:line` と重なる行はない。したがって `(prior: …)` タグは付かない

## サマリ

| 優先度 | 件数 |
|--------|------|
| CRITICAL | 0 |
| HIGH | 2 |
| MEDIUM | 2 |
| LOW | 1 |
| Dismissed (`FALSE_POSITIVE`) | 8 |

---

## Findings

### [HIGH] 匿名の `POST /api/jobs` から最大 20 ステップの LLM ジョブを無制限に投入できる

**Location**: `apps/web/src/app/api/jobs/route.ts:56`

**CWE**: CWE-770 (Allocation of Resources Without Limits or Throttling) / CWE-306 (Missing Authentication for Critical Function)

**Ingress**: `apps/web/src/app/api/jobs/route.ts:35` (`req.json()`)、`:40` (`supervisorPlanSchema.safeParse`)

**Review**: `VALID`

| Rule | 結果 | 理由 |
|------|------|------|
| R01 | PASS | 呼び出し元 (route) 自身がセッションを要求していない。`:56-58` は `auth()` の結果が `null` でも `userId: null` のまま `submitJob` へ進む |
| R02 | PASS | ヘッダ不足のような衛生問題ではない。課金を伴う外部 API 呼び出しを認証なしで増幅できる |
| R03 | PASS | 匿名の HTTP POST を繰り返すだけで発火する |
| R04 | N/A | |
| R05 | PASS | |
| R06 | PASS | 本番の route |
| R07 | PASS | `steps` は 1 リクエストあたり `MAX_PLAN_STEPS`=20 (`packages/schemas/src/workflows.ts:140,150`) で抑えられている。一方 `goal` と `document-generation.instructions` は `z.string().min(1)` だけで上限がない (`workflows.ts:59,149`)。リクエスト件数を抑えるレートリミットは `apps/web/src` のどこにもない (grep で `ratelimit` は 0 件、`proxy.ts`/`middleware.ts` も存在しない)。`JOB_TOKEN_BUDGET` を参照するのは承認再開パスだけ |
| R08 | N/A | |
| R09 | PASS | 実効的な緩和策が存在しない |
| R10 | PASS | 認証を経ずに処理を続ける分岐はここ |
| R11 | PASS | |
| R12 | PASS | 本文は未認証クライアントから届く |

各 `document-generation` ステップは `generateText` を 1 回呼ぶ (`packages/agents/src/supervisor.ts:342`)。Inngest 関数は `retries: 3` を持つ。つまり匿名の 1 リクエストで、上限のないプロンプト長の LLM 呼び出しを最大 20 回、失敗時はさらに再試行込みで、ワーカーのキューに積める。

**Viability**: `VIABLE`。標準の本番構成 (provider キーと Inngest キーを設定済み) でそのまま到達する。route のコメント (`:18-22`) が示すとおり、匿名受付は IdP が未整備な間の暫定措置にすぎない。サインイン用 route もマウントされていない (Dismissed #13 を参照) ため、現状は全リクエストが匿名になる。

**Score**: `(4 + 3) × 1.0 = 7.0` → HIGH
- Impact 4: provider キーの課金 (資産タグ CRITICAL) を無制限に消費できる。加えて単一ワーカーのキューが埋まると、全ユーザーのジョブが止まる (システム全体の可用性喪失)
- Likelihood 3: 公開 PoC はないが、自動化は自明
- Multiplier 1.0: 外部公開・ゼロクリック

**Fix**: `POST /api/jobs` でセッションを必須にする (`userId === null` なら 401)。そのうえで、ユーザー単位と IP 単位のレートリミット (Redis のトークンバケットなど) を route の前段に置く。`goal`/`instructions`/`query` には `.max()` を付け、ジョブ全体のトークン予算を `dispatch` 内でも検査する。

---

### [HIGH] 匿名の `POST /api/chat` が provider キーを無制限に消費できる

**Location**: `apps/web/src/app/api/chat/route.ts:46`

**CWE**: CWE-770 / CWE-306

**Ingress**: `apps/web/src/app/api/chat/route.ts:29` (`req.json()`)、`:34` (`chatRequestSchema.safeParse`)

**Review**: `VALID`

| Rule | 結果 | 理由 |
|------|------|------|
| R01 | PASS | route 自身がセッション不在のまま `createChatAgent(deps).stream()` を呼ぶ (`:46,75,85`) |
| R02 | PASS | 課金を伴う外部呼び出しを認証なしで行える |
| R03 | PASS | 匿名 POST の反復で発火する |
| R04 | N/A | |
| R05 | PASS | |
| R06 | PASS | |
| R07 | PASS | `chatRequestSchema` (`packages/schemas/src/chat.ts:8-23`) は `messages` の件数にもパートのサイズにも上限を持たない。`CHAT_TOKEN_BUDGET` (既定 200,000, `packages/schemas/src/env.ts:26`) と `isStepCount(MAX_STEPS)` (`chat-agent.ts:311`) は 1 実行の中のステップを止めるだけで、要求の件数は止めない。しかも予算は各ステップの後で評価されるため、初回ステップの入力 (クライアントが送る履歴) はモデルのコンテキスト長まで通る。レートリミットは存在しない |
| R08 | N/A | |
| R09 | PASS | |
| R10 | PASS | |
| R11 | PASS | |
| R12 | PASS | 本文は未認証クライアントから届く |

**Viability**: `VIABLE`。標準構成で到達する。

**Score**: `(3 + 3) × 1.0 = 6.0` → HIGH
- Impact 3: provider キーの課金消費とクォータ枯渇。1 リクエストの上限は `CHAT_TOKEN_BUDGET`/`MAX_STEPS` で部分的に縛られるため、jobs より 1 段低く見積もった
- Likelihood 3: 自動化は自明
- Multiplier 1.0: 外部公開

**Fix**: 認証を必須にする (または匿名枠を IP 単位で厳しく絞る)。route の前段にレートリミットを置き、`messages` の件数と総バイト数に上限を付ける。

---

### [MEDIUM] dev 用 compose がデータストアとエンジンを既定資格情報のまま全インタフェースに公開している

**Location**: `docker-compose.yml:31` (同 `:28-29`, `:47`, `:67-72`, `:127`)

**CWE**: CWE-1188 (Insecure Default Initialization of Resource) / CWE-798 (Use of Hard-coded Credentials)

**Ingress**: ネットワーク隣接の攻撃者 (脅威モデル §4) が届くポート。`docker-compose.yml:32` (`5432`)、`:48` (`6379`)、`:67-68` (`8288`/`8289`)、`:128` (`8000`)

**Review**: `VALID`

| Rule | 結果 | 理由 |
|------|------|------|
| R01 | N/A | 設定そのものの欠陥 |
| R02 | PASS | 単なる「モック資格情報」ではない。ポートに `127.0.0.1:` が付いていないため LAN から到達でき、到達した者は特権を得る。PostgreSQL 公式イメージの `POSTGRES_USER` はスーパーユーザーなので、`vaz`/`vaz` を知っていれば `COPY … FROM PROGRAM` で db コンテナ内のコマンドを実行できる。Redis は `requirepass` なし (`:43-55`)。Inngest は既知の `dev_event_key` と全ゼロの署名鍵を使う (`:70,72`) |
| R03 | PASS | 既定値のまま `docker compose up -d` するだけで成立する |
| R04 | N/A | |
| R05 | PASS | |
| R06 | PASS | パスはルートの compose。開発者が実際に使う |
| R07 | N/A | |
| R08 | PASS | 既定値として埋め込まれた資格情報 (dev 値) |
| R09 | PASS | ポートのバインド制限も認証もない |
| R10 | PASS | |
| R11 | PASS | |
| R12 | PASS | 攻撃者は LAN 上の任意のホスト |

到達した者は次のことができる。

- Postgres: `audit_log` と `job_step` の改ざん (承認の完全性、トークン予算)、RAG `chunk` の汚染、コンテナ内でのコマンド実行
- Redis: `job:<id>` へ任意の `JobEvent` を publish し、SSE に流す
- Inngest `:8288`: 既知の event key で `APPROVAL_EVENT` を直接送り、承認 route の consume-once 制御、予算検査、監査をすべて迂回してジョブを再開させる

**Viability**: `CONDITIONAL_VIABLE`。ファイル冒頭 (`:13-14`) が示すとおり、この compose は dev トポロジで本番構成ではない。成立には、開発者が共有ネットワーク上で既定値を上書きせずに起動していることが前提になる。なお Docker が公開したポートは、Linux ではホストの ufw/iptables の INPUT ルールを迂回する。

**Score**: `(3 + 4) × 0.8 × 0.7 = 3.92` → MEDIUM
- Impact 3: 影響は dev 環境のデータとコンテナに限られる (本番データではない)
- Likelihood 4: 既定資格情報の Postgres/Redis を狙う公開スキャナは武器化済み
- Multiplier 0.8 (LAN/内部) × 0.7 (`CONDITIONAL_VIABLE`)

**Fix**: 全 `ports` を `"127.0.0.1:${POSTGRES_PORT:-5432}:5432"` の形にする。`POSTGRES_PASSWORD`/`INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` は `${VAR:?}` で必須化する (既定値を廃止)。Redis には `--requirepass` を付け、`REDIS_URL` に資格情報を載せる。

---

### [MEDIUM] `services/agent` の `/eval/*` が認証なしで judge LLM のキーを消費する

**Location**: `services/agent/app/routes/eval.py:42` (同 `:60`)

**CWE**: CWE-306

**Ingress**: `services/agent/app/routes/eval.py:44` (`body: EvalRequest`)。到達経路は `docker-compose.yml:127-131` (`0.0.0.0:8000` に公開し、`ANTHROPIC_API_KEY` を注入する)

**Review**: `VALID`

| Rule | 結果 | 理由 |
|------|------|------|
| R01 | PASS | route 自体が認証依存を持たない。`app/main.py:28-30` にもミドルウェアや依存はない |
| R02 | PASS | ローカル限定のテストヘルパーではない。compose の `sidecar` プロファイルでは全インタフェースに公開され、課金キーを持つ |
| R03 | PASS | POST だけで発火する |
| R04 | N/A | |
| R05 | PASS | |
| R06 | PASS | `services/agent` は compose と Dockerfile で実際にビルド・起動される |
| R07 | PASS | `EvalRequest` (`app/schemas.py:35-37`) には `min_length` しかなく、`contexts` の件数にも文字列長にも上限がない。本文サイズの上限もない |
| R08 | N/A | |
| R09 | PASS | |
| R10 | PASS | |
| R11 | PASS | |
| R12 | PASS | 本文は呼び出し側が自由に決められる |

**Viability**: `CONDITIONAL_VIABLE`。sidecar は opt-in プロファイル (`docker-compose.yml:125`) で動く。本番の呼び出し元もない: `apps/web` と `apps/worker` からは呼ばれず、呼ぶのは evals (CI) と ingest CLI の `--via-parser` (`packages/rag/src/ingest/index.ts:327`) だけ。ベアメタルの `uvicorn` は既定で 127.0.0.1 にバインドするため、露出するのは compose 経由に限られる。

**Score**: `(3 + 3) × 0.8 × 0.7 = 3.36` → MEDIUM
- Impact 3: 開発者の Anthropic キーの課金消費
- Likelihood 3: 自動化は自明
- Multiplier 0.8 (LAN) × 0.7 (conditional)

**Fix**: sidecar に共有シークレットのヘッダ依存を付ける (`services/api` の `verify_api_key` と同じ形)。compose のポートは `127.0.0.1:` に限定し、`EvalRequest` には `max_length` (件数と文字数) を付ける。

---

### [LOW] `services/agent` の `/parse` が未認証・上限なしのアップロードを全量メモリに読み、イベントループを塞ぐ

**Location**: `services/agent/app/routes/parse.py:52` (同 `:54`)

**CWE**: CWE-770

**Ingress**: `services/agent/app/routes/parse.py:41` (`file: UploadFile`)

**Review**: `VALID`

| Rule | 結果 | 理由 |
|------|------|------|
| R01 | PASS | route 自身が `await file.read()` で全量を読む |
| R02 | PASS | 同上 (LAN に公開されている) |
| R03 | PASS | 大きなファイルを 1 つ送るだけで発火する |
| R04 | N/A | |
| R05 | PASS | |
| R06 | PASS | |
| R07 | PASS | アップロードサイズは攻撃者が決められ、アプリにもプロキシにも上限がない (`services/agent/app` 内に size-limit 系の実装はない)。`convert_document` は同期関数 (`app/parse/docling.py:33`) で、`async def` ハンドラから直接呼ばれるため、変換中はイベントループ全体が止まる |
| R08 | N/A | |
| R09 | PASS | |
| R10 | PASS | |
| R11 | PASS | |
| R12 | PASS | |

**Viability**: `CONDITIONAL_VIABLE` (#eval と同じ理由)

**Score**: `(2 + 3) × 0.8 × 0.7 = 2.8` → LOW
- Impact 2: 停止するのは本番の呼び出し元を持たない dev/CI 用 sidecar の可用性に限られる
- Likelihood 3
- Multiplier 0.56

**Fix**: ハンドラを `def` にする (FastAPI のスレッドプールで実行される) か、`run_in_threadpool(convert_document, …)` を使う。アップロードサイズに上限を設け、チャンク単位で読みながら閾値を超えたら 413 を返す。認証とポート制限は #eval と同じ対応で入れる。

---

## Hardening notes

R02 に当たる項目と、FP 判定ではあるが多層防御として残す価値がある項目。いずれも LOW 以下。

- **H1 — `TOOL_APPROVAL_SECRET` が任意** (`packages/schemas/src/env.ts:38`, `packages/agents/src/chat-agent.ts:317`): 未設定だと、チャットの承認は HMAC で束縛されない。本番デプロイでは起動時に必須化する (`NODE_ENV=production` なら未設定で fail-fast) のが望ましい。現状は `RECIPIENT_ALLOWLIST` (空) が唯一の実効的な統制になっている (Dismissed #5)。
- **H2 — 匿名ジョブを任意の認証ユーザーが操作できる** (`apps/web/src/lib/jobs.ts:79`): jobId が漏れた時点で効く。匿名投入を廃止する (HIGH の `POST /api/jobs` 指摘を修正すれば解消する) か、匿名ジョブに投入者だけが知る capability トークンを紐付ける。
- **H3 — Auth.js の `handlers` が未マウント** (`apps/web/src/lib/auth.ts:75`): `app/api/auth/[...nextauth]/route.ts` が存在しないため、誰もサインインできない。判定は fail-closed で、`/api/jobs/:id/*` と `/api/agent-api/stream` は常に 401 を返す。脆弱性ではない。ただし R5.1 の所有者認可が本番で一度も検証されない状態にある。
- **H4 — ワーカーが `jobId` の形式を検証しない** (`apps/worker/src/main.ts:359`): 空文字でないことしか見ておらず、`inngest.ts:61` の `if` 式補間は上流 (web route の `z.uuid()`) の検証に依存している。`parseJobRequest` でも `z.uuid()` を適用しておくと、補間の安全性がワーカー単体で閉じる。
- **H5 — SSE フレームを verbatim で書き出す** (`apps/web/src/app/api/jobs/[id]/stream/route.ts:92`): 現状は publisher が `JSON.stringify` を使うので改行は入らない。それでも `jobEventSchema` で検証し、再シリアライズしてから送れば、Redis 側の汚染 (compose の問題を参照) が SSE に波及しない。
- **H6 — `POST /v1/rag/ingest` に LLM 用レートリミットがない** (`services/api/app/api/v1/rag.py:27`): API キーを保持する単一の主体しか呼べず、グローバルの 1000/分と 10 MB のリクエスト上限もかかっている。ただ ingest が埋め込みを生成する構成なら、`enforce_llm_rate_limit` を揃えておく方が一貫する。
- **H7 — `Idempotency-Key` がそのまま `jobId` になる** (`apps/web/src/app/api/jobs/route.ts:58`): 呼び出し側が jobId を選べる。`uuidv5(namespace, userId + key)` のように呼び出し主体でスコープすると、他人の jobId と衝突する余地が構造的になくなる。
- **H8 — RAG 由来の間接プロンプトインジェクション** (`packages/agents/src/prompt.ts:62`): 区切りのエスケープはモデルが見る枠組みを守るものであり、権限境界ではない。現状の実効的な統制は 3 つある: `needsApproval: true` による承認強制、空の `RECIPIENT_ALLOWLIST`、スタブ transport。`RECIPIENT_ALLOWLIST` にエントリを追加したり実 transport を導入したりする変更は、本件を再判定する契機として扱う。

---

## Dismissed

| # | Location | CWE | 判定 | ルール / 理由 |
|---|----------|-----|------|---------------|
| 5 | `packages/agents/src/chat-agent.ts:317` | CWE-345 | FALSE_POSITIVE | **R09**: `sendEmail.execute` は承認の結果に関係なく、配信前に `assertAllowedRecipient` (`packages/tools/src/email.ts:111`) を呼ぶ。`RECIPIENT_ALLOWLIST` は空 (`packages/tools/src/allowlist.ts:22`) なので、偽造した承認でもすべての宛先で `RecipientNotAllowedError` になる。transport もスタブ (`email.ts:81-87`) である。**R05**: ステートレスなチャットの承認者はクライアント本人なので、偽造で得られるのは本人が正規に承認できることと同じであり、権限境界をまたがない。H1 を参照 |
| 6 | `apps/web/src/lib/jobs.ts:79` | CWE-639 | FALSE_POSITIVE | **R03**: 悪用には他人の jobId (投入者にだけ返るランダムな UUID v4, `jobs/route.ts:58,73`) を知っている必要がある。列挙経路はなく、未知・処理中・消費済みはすべて 404 にまとめられる。さらに現状はサインイン route がない (H3) ため、`callerId` を得られる者がいない (`jobs.ts:71`)。H2 を参照 |
| 7 | `apps/web/src/app/api/jobs/route.ts:58` | CWE-639 | FALSE_POSITIVE | **R03**: ヘッダは `z.uuid()` で検証される (`:49`)。既存ジョブとの衝突には被害者の jobId を知る必要がある。24 時間以内の再送は Inngest の `id` で重複排除され、再実行しても `job` の insert は `onConflictDoNothing({ target: job.id })` (`apps/worker/src/stores.ts:304`) なので所有者は書き換わらない。H7 を参照 |
| 8 | `apps/web/src/app/api/jobs/[id]/stream/route.ts:92` | CWE-74 | FALSE_POSITIVE | **R12**: 唯一の publisher は `JSON.stringify(event)` を送る (`apps/worker/src/publisher.ts:45`) ので、生の LF は含まれない。改行を混入させるには Redis への書き込み権限が必要で、その権限があれば正規の形の偽 `JobEvent` を直接 publish できる。フレーム注入で上乗せされる能力はない (R05)。H5 を参照 |
| 10 | `apps/worker/src/inngest.ts:61` | CWE-917 | FALSE_POSITIVE | **R09/R12**: `jobId` は唯一の公開入口で `z.uuid()` を通る (`apps/web/src/app/api/jobs/route.ts:49`、未指定時は `randomUUID()`)。`stepId` は `workflowStepSchema` の `z.uuid()` (`packages/schemas/src/workflows.ts:117`) で、ワーカーでも `supervisorPlanSchema.parse` (`apps/worker/src/main.ts:365`) で再検証される。Inngest へ直接イベントを送れるのは event key の保持者だけで、その者は承認イベントそのものを送れるため、式注入で得る追加の能力がない。H4 を参照 |
| 11 | `packages/agents/src/prompt.ts:62` | CWE-74 | FALSE_POSITIVE | **R09**: コーパスがモデルを誘導しても、`sendEmail` は `needsApproval: true` (`email.ts:106`) と sticky taint (`chat-agent.ts:315-320`) によって必ず人の承認に回る。承認後も空の allow-list (`allowlist.ts:22`) が配信を阻止する。**R05**: 区切りのエスケープは権限境界ではないので、迂回できても「宛先を制御したメール送信」という主張のクラスには到達しない。H8 を参照 |
| 12 | `services/api/app/api/v1/rag.py:27` | CWE-770 | FALSE_POSITIVE | **R12**: `verify_api_key` (`:31`) が必須なので、呼べるのは `API_SERVICE_KEY` を持つ単一の信頼された主体だけ。`apps/web` のリレーは `/v1/agent/stream` しか呼ばない (`apps/web/src/lib/agent-api.ts:69`)。**R07**: 上流の上限が存在する。グローバルの `RateLimitMiddleware` 1000/分 (`services/api/app/main.py:105-109`)、`RequestSizeLimitMiddleware` 10 MB (`main.py:125`)、`chunks` の 1–1000 件 × 100,000 文字 (`app/models/rag.py:14,31-36`)。H6 を参照 |
| 13 | `apps/web/src/lib/auth.ts:75` | CWE-287 | FALSE_POSITIVE | **R05**: `handlers` がマウントされていない (`apps/web/src` に `[...nextauth]` route がないことを確認済み) ため、正規のセッションは発行されない。それでも `auth()` は `null` を返し、`authorizeJobAccess` (`jobs.ts:69-72`) と agent-api route (`agent-api/stream/route.ts:40-42`) はどちらも 401 で閉じる (fail-closed)。認証の迂回は生じず、残るのは機能上の欠落だけ。H3 を参照 |
