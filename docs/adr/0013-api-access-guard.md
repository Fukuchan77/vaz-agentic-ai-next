# ADR-0013: `/api/chat` と `/api/jobs` はセッション必須・レート制限・入力上限で守る

- **Status**: 承認済み(2026-12-10)
- **承認**: 2026-12-10、Fukuchan77 がプロジェクトスレッドで HIGH から LOW までの全件修正を選んだ。
- **Date**: 2026-12-10
- **関連**: [`.sdd/reviews/security-review-20261210.md`](../../.sdd/reviews/security-review-20261210.md)

散文は日本語、識別子・型・パス・コードは英語。

## Context

レビューで、匿名の `POST /api/jobs`(1 リクエストで最大 20 回の LLM 呼び出し)と `POST /api/chat` が、認証もレート制限もなく provider キーの課金を消費できると判定された(HIGH)。route のコメントは「IdP のテナントがまだ無いので匿名」と述べていた。さらに Auth.js の `handlers` がマウントされておらず、誰もサインインできない。

## Decision

1. **セッションを既定で必須にする。** `AUTH_REQUIRED` は既定 `true`。`false` を明示したときだけ匿名を許す。ローカル開発と E2E(IdP がない)は `false` にする。ただし `NODE_ENV=production` では `false` を起動時に拒否する(誤設定で匿名の課金ルートが戻らないように)。`next start` で動く CI の E2E だけ、テスト名の別スイッチ `E2E_ALLOW_ANONYMOUS=true` で通す。本番はこれを設定しない。env でオフにできるのは、認証そのものの有無であって、allow-list(`ADMIN_EMAILS`、`RECIPIENT_ALLOWLIST`)ではない。allow-list を env にしない原則は変えない。
2. **匿名を許す設定でも、レート制限と入力上限は外せない。** どちらも env で無効化できない(上限値の調整だけできる)。
3. **レート制限は Redis の固定窓カウンタ。** キーは `user:<id>` と `ip:<addr>` の 2 本で、両方を通す。Redis に届かないときはプロセス内カウンタに退避する(キー数に上限があり、上限では未知のキーを `429` にする。期限切れは先頭から消すので 1 回あたり O(1))。失敗時に開放(無制限)にはしない。複数インスタンスでは退避中の上限がインスタンス数倍になるが、無制限よりよい。
4. **IP は `TRUSTED_PROXY_HOPS`(既定 0)で決める。** 既定ではヘッダを読まない(アプリへ直接届くクライアントは `x-forwarded-for` を自分で書けるため)。プロキシ背後で 1 以上にすると、右から数えた位置の値を使い、クライアントが先頭に足した偽の値は無視する。`x-real-ip` は検証できないので読まない。IP を特定できないとき、匿名は 1 つの `unknown` バケットにまとめ(厳しい側)、サインイン済みはユーザー単位だけで制限する(全員を 1 バケットに入れない)。
5. **入力上限は定数で持つ。** `@vaz/schemas` の定数にし、変更は reviewed な commit にする(`MAX_PLAN_STEPS` と同じ扱い)。
6. **Auth.js の `handlers` をマウントする。** 配線だけで、テナントがないため往復は検証できない。

## Consequences

- 既定の構成では、サインインしないとチャットできない。IdP を設定していない開発者は `AUTH_REQUIRED=false` を `.env.local` に書く。
- プロキシ背後に置くときは `TRUSTED_PROXY_HOPS` の設定が要る(未設定では匿名の IP 制限が 1 バケットになる)。
- レート制限の窓と上限(`RATE_LIMIT_*`)は運用で調整できる。
- Redis 障害時にも制限は効くが、インスタンスごとになる。

## 追記(2026-12-27): チャットの中断・パート型・生成の上限

アクセスガードを通った後のリクエストにも上限と制限を置く。

1. **中断はモデルまで伝える。** `/api/chat` は `req.signal` を `streamText` の `abortSignal` に渡す。渡さないと、停止ボタンや切断の後も生成が続き、課金される。中断した実行は `onEnd` を通らないので停止理由を持たない。span 属性 `vaz.aborted` とログで記録し、[ADR-0004](0004-stop-reason-vocabulary.md) の 4 値は変えない。
2. **パート型は role ごとの許可リスト。** `file` / `reasoning-file` / `source-url` は AI SDK がサーバー側で URL を取得する(SSRF。SDK が拒否するのはプライベートアドレスの直書きだけで、DNS の解決先は見ない)。添付を使う機能を足すときは、取得先の検証を先に決めてから型を追加する。`dynamic-tool` は、存在しないツール呼び出しの記録として許可する。
3. **生成に上限を置く。** 1 ステップの出力は `MAX_CHAT_OUTPUT_TOKENS`(2048)、1 実行の時間は `CHAT_TIMEOUT_MS`(120 秒。ローカル Ollama と RAG を考慮)。どちらも `@vaz/schemas` の定数で、env では変えない。上限で切れた回答に画面上の通知はない。

## 追記(2026-12-27): ジョブの参照・承認と匿名モード

`AUTH_REQUIRED=false` は `POST /api/jobs` を匿名で通すが、参照と承認はセッションを要求していたため、IdP のない環境では投入したジョブを誰も見られなかった。

1. **`AUTH_REQUIRED=false` では、セッションがなくても、所有者のないジョブに限り一覧・詳細・進捗・承認を許す。** 所有者のあるジョブは `403` のまま。`NODE_ENV=production` は `AUTH_REQUIRED=false` を起動時に拒否するので、本番の認可は変わらない。
2. この設定では、到達できる誰もが匿名ジョブを一覧・承認できる。開発用であり、共有ネットワークに公開しない。

## 追記(2026-12-28): 応答ヘッダーと入力の文字数上限

1. **全パスに基本の応答ヘッダーを付ける。** `apps/web/next.config.ts` で `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`、`X-Frame-Options: DENY`、`Permissions-Policy`(camera / microphone / geolocation を無効)。script / style を制限する CSP は、Next.js のインラインスクリプトに要求ごとの nonce が要るので別の設計にする。HSTS は TLS を終端する側で付ける。
2. **user の 1 メッセージの文字数は `MAX_USER_TEXT_CHARS`(8000)まで。** text パートの合計で数え、超過は `400`。入力欄にも同じ値の `maxLength` を付ける。クライアントは全履歴を毎回送るので、上限超の 1 件が履歴に残ると以後の要求も `400` になる。画面からは入力できないため起きない。

## 追記(2026-12-28): `REDIS_URL` はパスワード必須

`REDIS_URL` の既定値(`redis://redis:6379`、認証なし)を廃止した。`@vaz/schemas/infra-env` は、パスワードのある `redis://` / `rediss://` URL だけを受け付ける。

- worker は未設定やパスワードなしで起動に失敗する。
- web のレート制限は、この場合もプロセス内カウンタに退避する(決定 3 のまま)。進捗の SSE は接続せずに失敗する。
- DB だけを使う処理(web の DB、ingest CLI)は `REDIS_URL` を要求しない。
- `scripts/up.sh` は dev サーバーにも `.env.local` を渡す。Next.js はリポジトリ直下の env ファイルを読まない。

## 追記(2027-01-02): 開発時の公開範囲とジョブの冪等キー

姉妹の `agentic-doc-starter` の実装レビューで見つかった点を当てはめた([横断レビュー §13](../cross-repo-adoption-review.md))。

1. **開発サーバーは `127.0.0.1` で待ち受ける。** `next dev` の既定は全インターフェースで、`AUTH_REQUIRED=false` の開発機では同じネットワークの誰もが API キーを使えた。LAN に出すときは `mise run dev:lan` を明示して使う。`next start` は変えない。
2. **`Idempotency-Key` をそのまま `jobId` にしない。** `jobId` は呼び出し元・キー・検証済みの plan から導く(`apps/web/src/lib/job-id.ts`)。キーを `jobId` にすると、他人のジョブと id が衝突し、同じキーで送った別の plan は捨てられたのに `202` が返った。同じ利用者が同じ内容を再送したときだけ同じ `jobId` になる。重複の排除は Inngest のイベント id の保持期間内に限る(従来と同じ)。期間を過ぎた再送は同じ `jobId` で再実行される。

## 再検討条件

- 利用者ごとの課金上限が要るとき(固定窓ではなく、トークン単位の予算を DB に持つ)。
- 複数インスタンスで Redis 障害が頻発するとき(退避の方針を失敗時拒否に変える)。
- IdP のテナントが用意できたとき(R5 のサインイン往復を E2E で検証する)。
