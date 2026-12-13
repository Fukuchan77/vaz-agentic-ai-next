# 016-security-review-remediation

## Project Description

[`.sdd/reviews/security-review-20261210.md`](../../../.sdd/reviews/security-review-20261210.md)(脅威モデルは [`.sdd/security/threat-model.md`](../../../.sdd/security/threat-model.md))の指摘を修正する。対象は HIGH 2 件(匿名の `POST /api/jobs` と `POST /api/chat`)、MEDIUM 2 件(compose の公開範囲、`services/agent` の `/eval/*` 認証)、LOW 1 件(`/parse` の上限なしアップロード)と、安価な Hardening note(H1・H3・H4・H5)。設計判断は [ADR-0013](../../../docs/adr/0013-api-access-guard.md)。

## Requirements

### Web アプリ(HIGH)

- **R1 (認証必須)**: `POST /api/chat` と `POST /api/jobs` は、Auth.js のセッションが無いと `401` を返す。既定で必須とし、`AUTH_REQUIRED=false` を明示したときだけ匿名を許す(ローカル開発と E2E 用)。匿名を許すときも R2〜R4 は効く。`NODE_ENV=production` での `AUTH_REQUIRED=false` はガードが拒否する(R6 の `TOOL_APPROVAL_SECRET` と同じ production 条件)。`next start` で動く CI の E2E だけは、テスト名の別スイッチ `E2E_ALLOW_ANONYMOUS=true` を併記して通す。
- **R2 (レート制限)**: 2 つの route の前段に、ユーザー単位と IP 単位の固定窓カウンタを置く。超過は `429` と `Retry-After`。カウンタは Redis に置き、Redis に届かないときはプロセス内に退避する(開放しない)。退避先のキー数には上限があり、上限では未知のキーを拒否する(既存の窓を押し出さない)。クライアント IP は `TRUSTED_PROXY_HOPS`(既定 `0` = ヘッダを信用しない。`x-real-ip` は読まない)で決め、IP を特定できないときサインイン済みユーザーはユーザー単位だけで制限する。窓あたりの上限は env で調整できる。
- **R3 (入力上限)**: `goal`・`instructions`・`query`・`operation`・`citations`、チャットの `messages` の件数、リクエスト本文のバイト数に上限を付ける。上限を超えたら `400` / `413`。上限値は `@vaz/schemas` の定数で、変えるのは reviewed な変更。
- **R4 (ジョブのトークン予算)**: `createSupervisorWorkflow.dispatch` が、ステップの合計トークンが `JOB_TOKEN_BUDGET` に達した時点で、残りのステップを実行せずに失敗にする。さらに既定の `document-generation` は、プロンプトの分(1 文字 1 トークンの上限見積り)を差し引いた残予算を `maxOutputTokens` に渡し、1 回の呼び出しが予算を超えないようにする。残りがプロンプトにも足りなければ呼ばずに失敗にする。承認再開の経路だけが予算を見る状態をなくす。
- **R5 (Auth.js の配線)**: `app/api/auth/[...nextauth]/route.ts` で `handlers` をマウントし、R1 のサインインが成立するようにする。

### Hardening(安価なもの)

- **R6 (H1)**: `NODE_ENV=production` で `TOOL_APPROVAL_SECRET` が未設定なら、チャットは起動しない(500、ログに理由)。それ以外では従来どおり警告だけ。
- **R7 (H4)**: ワーカーの `parseJobRequest` も `jobId` に `z.uuid()` を適用する。
- **R8 (H5)**: ジョブ SSE は Redis から受けたフレームを `jobEventSchema` で検証し、再シリアライズして送る。検証に落ちたフレームは捨てる。

### インフラと sidecar(MEDIUM / LOW)

- **R9 (compose)**: すべての `ports` を `127.0.0.1:` に限定する。`POSTGRES_PASSWORD`・`INNGEST_EVENT_KEY`・`INNGEST_SIGNING_KEY`・`REDIS_PASSWORD`・`AGENT_SERVICE_KEY` の既定値を廃止し、未設定なら `${VAR:?}` で起動を止める。Redis は `--requirepass` を付ける。例外: `AGENT_SERVICE_KEY` は compose が profile 無効のサービスも補間するため `:?` にできず、空を許す。sidecar 側が空・空白の鍵を「未設定」とみなして全リクエストを 401 にし(fail closed)、起動時に警告する。
- **R10 (`/eval/*` 認証)**: `services/agent` の `/eval/*` と `/parse` に `X-API-Key` の共有シークレット依存を付ける(`services/api` の `verify_api_key` と同じ形)。鍵が未設定・空・空白なら全リクエストを拒否する。認証と本文サイズ上限は multipart/JSON の解析より前に動く ASGI ミドルウェアで行う(FastAPI は依存関係より先に本文を解析するため)。TS の呼び出し側(`@vaz/rag` の `--via-parser`、`@vaz/evals`)はヘッダを送る。
- **R11 (`EvalRequest` 上限)**: `contexts` の件数、各要素・`question`・`answer` の文字数に `max_length` を付ける。
- **R12 (`/parse`)**: 変換を `run_in_threadpool` で実行し、アップロードをチャンク読みして上限を超えたら `413`(上の ASGI ミドルウェアが解析前にも同じ上限を適用する)。

## Non-Functional Requirements

- **NFR-1**: 既存の承認経路の不変条件(`AGENTS.md` の「Approval-path invariants」「Existence concealment」)を変えない。
- **NFR-2**: ロガーに生のプロンプトやツール引数を出さない。レート制限のキーは user id と IP だけで、本文を含まない。
- **NFR-3**: env の読み取りは `@vaz/schemas` のスキーマ経由に限る。

## Verification

- 各 route の単体テスト(401・429・400/413・正常系)、`packages/schemas` の上限テスト、`packages/agents` の予算テスト、`services/agent` の pytest(401・413・上限)。
- `tests/repo/` に compose の公開範囲ガード(`127.0.0.1:` と `${VAR:?}`)。
- OWASP 2 文書の該当行(LLM10 / T6 / T3)を更新し、`owasp-mapping-citations.spec.ts` を通す。

## Out of Scope / Future Work

- H2(匿名ジョブの操作)は R1 で匿名投入が無くなるため解消する。`AUTH_REQUIRED=false` の間は残る。
- `REDIS_URL` の既定(`redis://redis:6379`)はパスワードなしのまま。compose は worker/engine にパスワード付き URL を渡し、`.env.example` のホスト用 URL もパスワード付き。web 側が未設定のまま起動すると、レート制限はインスタンス内カウンタに退避し、SSE は NOAUTH で失敗する(警告をログに出す)。必須化は別件。
- H6(`/v1/rag/ingest` の LLM 用レート制限)、H7(`Idempotency-Key` の主体スコープ)、H8(間接プロンプトインジェクション)は別件。`.sdd/reviews/security-review-20261210.md` の Hardening notes に残す。
- 他リポジトリの修正から得た追加案(別件): チャットの part type 許可リスト(`file` / `source-url` は AI SDK がサーバー側で URL を取得するため SSRF 面になる)、`maxOutputTokens` とタイムアウト、`/api/jobs/:id/approve` で承認者と投入者が同一でないことの検査。
- 本番の IdP テナントでのサインイン往復の検証(R5 のマウントは配線のみ。テナントが必要)。
